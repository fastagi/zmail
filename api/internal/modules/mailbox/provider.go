package mailbox

import (
	"github.com/google/wire"

	"github.com/fastagi/zmail/api/internal/domain"
	"github.com/fastagi/zmail/api/internal/infra/config"
	"github.com/fastagi/zmail/api/internal/infra/mailtransport"
	"github.com/fastagi/zmail/api/internal/infra/ratelimit"
	"github.com/fastagi/zmail/api/internal/starter/assembly"
)

// ProviderSet is the provider set for this starter.
var ProviderSet = wire.NewSet(
	NewRepository,
	wire.Bind(new(domain.MailboxRepository), new(*repository)),
	wire.Bind(new(domain.MailTemplateRepository), new(*repository)),
	wire.Bind(new(domain.MailBroadcastRepository), new(*repository)),
	wire.Bind(new(domain.MailDomainRepository), new(*repository)),
	wire.Bind(new(domain.MailOrganizeRepository), new(*repository)),
	wire.Bind(new(domain.MailZoneRepository), new(*repository)),
	wire.Bind(new(domain.TransactionalMailRepository), new(*repository)),
	wire.Bind(new(domain.MailBroadcastDispatcher), new(*service)),
	wire.Bind(new(domain.MailZoneChecker), new(*service)),
	wire.Bind(new(domain.MailboxOperatorConsole), new(*service)),
	wire.Bind(new(domain.MailTriageWorker), new(*service)),
	wire.Bind(new(domain.MailTriagePort), new(*service)),
	wire.Bind(new(domain.MailAgentGrantPort), new(*service)),
	wire.Bind(new(domain.MailTransactionalPort), new(*service)),
	wire.Bind(new(domain.MailBroadcastPort), new(*service)),
	wire.Bind(new(domain.MailDomainPort), new(*service)),
	wire.Bind(new(domain.ExternalMailPort), new(*service)),
	wire.Bind(new(domain.ExternalMailSyncWorker), new(*service)),
	wire.Bind(new(domain.MailAgentEventPruner), new(*service)),
	wire.Bind(new(domain.MailClientStore), new(*service)),
	wire.Bind(new(domain.MailSubmissionStore), new(*service)),
	// API keys may be restricted to the domains an organization sends from.
	wire.Bind(new(domain.SendingDomainDirectory), new(*service)),
	// Owners and members are validated against the organization starter's memberships.
	NewMembershipDirectory,
	// Console test sends go to the caller's account address, read through the user starter.
	NewAccountDirectory,
	mailtransport.New,
	mailtransport.NewSESFromConfig,
	mailtransport.NewDomainProvider,
	SettingsFromConfig,
	// The product webhook catalog: the webhook starter's definitions plus the mail events.
	NewWebhookCatalog,
	NewWebhookNotifier,
	wire.Bind(new(mailNotifier), new(*webhookNotifier)),
	// Broadcast notices go to the notification center and, through the system mailer, by email.
	NewBroadcastNoticeSender,
	// Domain mail events decouple inbound delivery from downstream event subscribers.
	NewMailEventPublisher,
	ProvideService,
	wire.Bind(new(Service), new(*service)),
	NewHandler,
	NewOperatorMetricsHandler,
	NewOperatorProvidersHandler,
	NewOperatorSESEventsHandler,
)

// ProvideService builds the service with the organization starter's roster inviter, which sends
// the invitations of a roster import, and the notification starter's publisher, which receives the
// mail.received notifications of new inbound mail.
func ProvideService(
	repo domain.MailboxRepository,
	memberships membershipDirectory,
	templates domain.MailTemplateRepository,
	contacts domain.MailContactRepository,
	broadcasts domain.MailBroadcastRepository,
	organize domain.MailOrganizeRepository,
	domains domain.MailDomainRepository,
	zones domain.MailZoneRepository,
	domainProvider mailtransport.DomainProvider,
	transport mailtransport.Transport,
	sesTransport *mailtransport.SES,
	notifier mailNotifier,
	settings Settings,
	transactional domain.TransactionalMailRepository,
	limits *ratelimit.Stores,
	accounts accountDirectory,
	notices broadcastNoticeSender,
	inviter domain.OrganizationRosterInviter,
	notifications domain.NotificationPublisher,
	reverifier domain.CredentialReverifier,
	mailEvents domain.MailEventPublisher,
	cfg *config.Config,
) *service {
	svc := NewService(repo, memberships, templates, contacts, broadcasts, organize, domains, zones, domainProvider,
		transport, notifier, settings, transactional, limits, accounts, notices)
	if sesTransport != nil {
		svc.sesTransport = sesTransport
	}
	mailConfig := cfg.Mailbox.Resolved(cfg.IsProduction())
	if mailConfig.Provider != config.MailboxProviderCloudflare &&
		mailConfig.CloudflareAccountID != "" && mailConfig.CloudflareAPIToken != "" {
		svc.cloudflareTransport = mailtransport.NewCloudflare(mailConfig)
	}
	svc.inviter = inviter
	svc.notifications = notifications
	svc.reverifier = reverifier
	svc.mailEvents = mailEvents
	return svc
}

// NewMembershipDirectory reads memberships through the organization starter's repository.
func NewMembershipDirectory(organizations domain.OrganizationRepository) membershipDirectory {
	return organizations
}

// NewAccountDirectory reads accounts through the user starter's repository.
func NewAccountDirectory(users domain.UserRepository) accountDirectory {
	return users
}

// NewStarterManifest describes the mailbox starter: its dependencies, modules, routes, and migrations.
func NewStarterManifest(handler *Handler, extra ...assembly.Module) assembly.StarterManifest {
	opts := []assembly.StarterManifestOption{
		assembly.WithStarterSummary("Organization mailboxes that send through Cloudflare Email Service and receive from its Email Worker."),
		assembly.WithStarterDependencies(config.StarterUser, config.StarterAudit, config.StarterAPIKey, config.StarterOrganization),
		assembly.WithStarterModule(handler),
	}
	for _, mod := range extra {
		opts = append(opts, assembly.WithStarterModule(mod))
	}
	opts = append(opts, assembly.WithStarterMigrationNames(
		"2026_11_16_100000_create_mailbox_tables",
		"2026_11_16_110000_add_mail_message_idempotency",
		"2026_11_17_090000_move_mailboxes_to_organizations",
		"2026_11_17_100000_create_mail_message_events",
		"2026_11_17_110000_create_mail_attachments",
		"2026_11_17_120000_create_mail_templates",
		"2026_11_17_130000_create_mail_contacts",
		"2026_11_17_140000_create_mail_broadcasts",
		"2026_11_17_150000_create_mail_domains",
		"2026_11_17_160000_add_broadcast_safety",
		"2026_11_18_090000_add_mail_template_design",
		"2026_11_18_100000_add_mail_broadcast_variables",
		"2026_11_19_090000_add_mailbox_access",
		"2026_11_19_100000_add_per_person_reads",
		"2026_11_19_100000_create_mail_zones",
		"2026_11_20_090000_add_send_queue",
		"2026_11_21_090000_add_mail_organize",
		"2026_11_21_090100_backfill_mail_threads",
		"2026_11_22_090000_add_mail_roles",
		"2026_11_22_090100_add_mail_inbox_index",
		"2026_11_23_080000_add_send_lanes",
		"2026_11_23_100000_add_transactional_templates",
		"2026_11_23_110000_create_transactional_messages",
		"2026_11_23_120000_create_mail_suppressions",
		"2026_11_24_090000_add_mail_unread_index",
		"2026_11_25_090000_add_mailbox_directory_index",
		"2026_11_25_120000_create_platform_accounts",
		"2026_11_26_090000_add_mail_triage",
		"2026_11_28_090000_add_external_mail",
		"2026_11_30_090000_add_mail_outbound_time_index",
		"2026_12_01_090100_create_mail_content_access_audits",
		"2026_12_02_090000_mail_cloudflare",
		"2026_12_03_090000_open_mail_connectors",
		"2026_12_04_090000_add_mailbox_origin",
		"2026_12_05_090000_add_mail_agent_grants",
		"2026_12_06_090000_add_external_mail_sync_ops",
		"2026_12_07_090000_add_shared_external_mail",
		"2026_12_08_090000_add_connected_mailbox_send",
		"2026_12_09_090000_add_mail_signatures",
		"2026_12_10_090000_add_mail_drafts",
		"2026_12_11_090000_add_mail_thread_assignments",
		"2026_12_12_090000_add_mail_thread_notes",
		"2026_12_13_090000_add_mail_deleted_sends",
		"2026_12_14_090000_add_external_mail_tenants",
		"2026_12_15_090000_add_external_mail_push",
		"2026_12_16_090000_add_external_mail_provider_releases",
		"2026_12_17_090000_add_external_mail_release_owner",
		"2026_12_19_090000_add_mail_domain_error_code",
		"2026_12_20_090000_add_broadcast_notices",
		"2026_12_21_100000_add_mailbox_pending_owner",
		"2026_12_24_090000_add_mail_message_sources",
		"2026_12_24_100000_add_mail_imap_uids",
		"2026_12_24_120000_add_mail_app_passwords",
		"2026_12_25_090000_add_mail_submission_fields",
		"2026_12_26_100000_add_member_welcome_mail",
		"2026_12_27_120000_add_mail_domain_default",
		"2026_12_27_140000_add_member_welcome_resends",
		"2026_12_30_090000_widen_external_mail_backfill_days",
		"2026_12_31_090000_add_mailbox_pending_members",
		"2027_01_01_090000_add_message_schedule_and_snooze",
		"2027_01_02_090000_add_mail_bot_settings",
		"2027_01_03_090000_add_mail_domain_own_dns",
		"2027_01_03_090000_encrypt_mail_bot_whatsapp_webhook",
		"2027_01_03_100000_add_outbound_message_provider",
		"2027_01_04_090000_add_public_mailbox_freeze",
		"2027_01_04_100000_add_mail_recipient_count",
		"2027_01_08_090000_add_mail_ses_connections",
		"2027_01_12_090000_add_mail_draft_bcc",
		"2027_01_13_090000_raise_mail_size_limits",
		"2027_01_14_090000_add_mail_in_flight_index",
	),
	)
	return assembly.NewStaticStarterManifest(config.StarterMailbox, opts...)
}
