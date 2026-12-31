package mailbox

import (
	"strconv"
	"time"

	"github.com/fastagi/zmail/api/internal/domain"
)

// CreateMailboxRequest asks for a new address on the shared domain, or on Domain when it names a
// verified domain of the organization. Type, owner, and members are validated by the service, so
// every access mistake answers MAILBOX.ACCESS_INVALID.
type CreateMailboxRequest struct {
	LocalPart   string `json:"local_part" binding:"required,max=64"`
	DisplayName string `json:"display_name" binding:"max=120"`
	Domain      string `json:"domain" binding:"max=253"`
	// Type is "personal" or "shared".
	Type string `json:"type" binding:"max=16"`
	// OwnerUserID is required for a personal mailbox and must be absent for a shared one.
	OwnerUserID uint `json:"owner_user_id"`
	// Members are required for a shared mailbox: 1 to 100, each user once.
	Members []MailboxMemberRequest `json:"members" binding:"omitempty,dive"`
}

// MailboxMemberRequest names one member of a new shared mailbox.
type MailboxMemberRequest struct {
	UserID     uint   `json:"user_id"`
	Permission string `json:"permission" binding:"max=16"`
}

func (r CreateMailboxRequest) input() CreateMailboxInput {
	members := make([]MailboxMemberInput, 0, len(r.Members))
	for _, member := range r.Members {
		members = append(members, MailboxMemberInput{UserID: member.UserID, Permission: domain.MailboxPermission(member.Permission)})
	}
	return CreateMailboxInput{
		LocalPart:   r.LocalPart,
		DisplayName: r.DisplayName,
		Domain:      r.Domain,
		Type:        domain.MailboxType(r.Type),
		OwnerUserID: r.OwnerUserID,
		Members:     members,
	}
}

// SetMailboxWebhookSettingRequest turns a shared mailbox's mail webhooks on or off.
type SetMailboxWebhookSettingRequest struct {
	Enabled *bool `json:"enabled" binding:"required"`
}

// HandOverMailboxRequest names the successor of a personal mailbox.
type HandOverMailboxRequest struct {
	SuccessorUserID uint `json:"successor_user_id" binding:"required"`
}

// DeleteMailboxSealedMessagesRequest confirms deleting a mailbox's sealed history with its address.
type DeleteMailboxSealedMessagesRequest struct {
	ConfirmAddress string `json:"confirm_address" binding:"required,max=320"`
}

// MailboxSealedDeletionResponse counts what deleting the sealed history removed.
type MailboxSealedDeletionResponse struct {
	DeletedMessages   int64 `json:"deleted_messages"`
	DeletedBroadcasts int64 `json:"deleted_broadcasts"`
}

// SetMailboxMemberRequest sets one member's permission.
type SetMailboxMemberRequest struct {
	Permission string `json:"permission" binding:"required,max=16"`
}

// MailboxMemberResponse is one member of a shared mailbox.
type MailboxMemberResponse struct {
	UserID     uint      `json:"user_id"`
	Permission string    `json:"permission"`
	GrantedBy  uint      `json:"granted_by"`
	CreatedAt  time.Time `json:"created_at"`
}

func toMailboxMemberResponse(member *domain.MailboxMember) MailboxMemberResponse {
	return MailboxMemberResponse{
		UserID:     member.UserID,
		Permission: string(member.Permission),
		GrantedBy:  member.GrantedBy,
		CreatedAt:  member.CreatedAt,
	}
}

// MailboxAccessEventResponse is one entry of a mailbox's access history.
type MailboxAccessEventResponse struct {
	ID            uint           `json:"id"`
	Type          string         `json:"type"`
	ActorUserID   *uint          `json:"actor_user_id"`
	SubjectUserID *uint          `json:"subject_user_id"`
	Detail        map[string]any `json:"detail"`
	CreatedAt     time.Time      `json:"created_at"`
}

func toMailboxAccessEventResponses(events []*domain.MailboxAccessEvent) []MailboxAccessEventResponse {
	items := make([]MailboxAccessEventResponse, 0, len(events))
	for _, event := range events {
		detail := event.Detail
		if detail == nil {
			detail = map[string]any{}
		}
		items = append(items, MailboxAccessEventResponse{
			ID:            event.ID,
			Type:          string(event.Type),
			ActorUserID:   event.ActorUserID,
			SubjectUserID: event.SubjectUserID,
			Detail:        detail,
			CreatedAt:     event.CreatedAt,
		})
	}
	return items
}

// SendMailMessageRequest asks to send one message from a mailbox.
type SendMailMessageRequest struct {
	// To, Cc, and Bcc are checked by the service, so every recipient rule answers MESSAGE_INVALID.
	To []string `json:"to"`
	Cc []string `json:"cc"`
	// Bcc are blind copies: delivered, but named in no header the recipients see.
	Bcc []string `json:"bcc"`
	// Subject, Text, and HTML are required unless Template is given; the service decides.
	Subject   string `json:"subject"`
	Text      string `json:"text" binding:"max=262144"`
	HTML      string `json:"html" binding:"max=262144"`
	InReplyTo string `json:"in_reply_to" binding:"max=900"`
	// Attachments are optional files; content is standard base64. The decoded total is bounded
	// by the service.
	Attachments []MailAttachmentRequest `json:"attachments" binding:"omitempty,max=10,dive"`
	// Template sends a stored template in place of Subject, Text, and HTML.
	Template *MailTemplateSendRequest `json:"template"`
	// ScheduledAt, when set, queues the message for future delivery instead of sending now.
	ScheduledAt *time.Time `json:"scheduled_at,omitempty"`
}

// MailAttachmentRequest is one file to attach to an outbound message.
type MailAttachmentRequest struct {
	Filename    string `json:"filename" binding:"required,max=255"`
	ContentType string `json:"content_type" binding:"max=127"`
	Content     string `json:"content" binding:"required"`
}

// SendOutboundMailRequest asks to send one message with an API key. From names one of the key
// owner's mailboxes.
type SendOutboundMailRequest struct {
	From string `json:"from" binding:"required,max=320"`
	SendMailMessageRequest
}

func (r SendMailMessageRequest) input(idempotencyKey string) SendInput {
	attachments := make([]AttachmentInput, 0, len(r.Attachments))
	for _, attachment := range r.Attachments {
		// An HTTP request never places a file inline.
		attachments = append(attachments, AttachmentInput{
			Filename: attachment.Filename, ContentType: attachment.ContentType, Content: attachment.Content,
		})
	}
	var template *TemplateSendInput
	if r.Template != nil {
		template = &TemplateSendInput{ID: r.Template.ID, Variables: r.Template.Variables}
	}
	return SendInput{
		Template:       template,
		Attachments:    attachments,
		To:             r.To,
		Cc:             r.Cc,
		Bcc:            r.Bcc,
		Subject:        r.Subject,
		Text:           r.Text,
		HTML:           r.HTML,
		InReplyTo:      r.InReplyTo,
		IdempotencyKey: idempotencyKey,
		ScheduledAt:    r.ScheduledAt,
	}
}

// UpdateMailMessageRequest marks, stars, moves, snoozes, or labels one message. Every field is
// optional; the service checks access and the referenced folder and labels before it validates the
// rules, so binding enforces only JSON types.
type UpdateMailMessageRequest struct {
	Read      *bool   `json:"read"`
	Starred   *bool   `json:"starred"`
	Placement *string `json:"placement"`
	FolderID  *uint   `json:"folder_id"`
	// LabelIDs replaces every label of the message.
	LabelIDs     *[]uint    `json:"label_ids"`
	SnoozedUntil *time.Time `json:"snoozed_until,omitempty"`
	ClearSnooze  *bool      `json:"clear_snooze,omitempty"`
}

func (r UpdateMailMessageRequest) update() MessageUpdate {
	return MessageUpdate{
		Read: r.Read, Starred: r.Starred, Placement: placementPointer(r.Placement), FolderID: r.FolderID,
		SetLabelIDs: r.LabelIDs, SnoozedUntil: r.SnoozedUntil, ClearSnooze: r.ClearSnooze,
	}
}

// UpdateMailMessagesRequest applies one change to up to 100 messages. Like
// UpdateMailMessageRequest, its rules are checked by the service.
type UpdateMailMessagesRequest struct {
	MessageIDs     []uint     `json:"message_ids"`
	Read           *bool      `json:"read"`
	Starred        *bool      `json:"starred"`
	Placement      *string    `json:"placement"`
	FolderID       *uint      `json:"folder_id"`
	AddLabelIDs    []uint     `json:"add_label_ids"`
	RemoveLabelIDs []uint     `json:"remove_label_ids"`
	SnoozedUntil   *time.Time `json:"snoozed_until,omitempty"`
	ClearSnooze    *bool      `json:"clear_snooze,omitempty"`
}

func (r UpdateMailMessagesRequest) update() MessageUpdate {
	return MessageUpdate{
		Read: r.Read, Starred: r.Starred, Placement: placementPointer(r.Placement), FolderID: r.FolderID,
		AddLabelIDs: r.AddLabelIDs, RemoveLabelIDs: r.RemoveLabelIDs,
		SnoozedUntil: r.SnoozedUntil, ClearSnooze: r.ClearSnooze,
	}
}

func placementPointer(value *string) *domain.MailPlacement {
	if value == nil {
		return nil
	}
	placement := domain.MailPlacement(*value)
	return &placement
}

// MailMessageUpdatesResponse counts the messages a batch update applied to.
type MailMessageUpdatesResponse struct {
	Updated int `json:"updated"`
}

// MailTrashPurgeResponse counts the messages emptying the trash deleted.
type MailTrashPurgeResponse struct {
	Deleted int `json:"deleted"`
}

// MailFolderRequest names a folder. The service trims and checks the name.
type MailFolderRequest struct {
	Name string `json:"name"`
}

// MailLabelRequest names and colors a label. The service trims the name and checks both.
type MailLabelRequest struct {
	Name  string `json:"name"`
	Color string `json:"color"`
}

// MailFolderResponse is one folder of a mailbox.
type MailFolderResponse struct {
	ID        uint      `json:"id"`
	Name      string    `json:"name"`
	CreatedAt time.Time `json:"created_at"`
}

// MailLabelResponse is one label of a mailbox.
type MailLabelResponse struct {
	ID        uint      `json:"id"`
	Name      string    `json:"name"`
	Color     string    `json:"color"`
	CreatedAt time.Time `json:"created_at"`
}

func toMailFolderResponse(folder *domain.MailFolder) MailFolderResponse {
	return MailFolderResponse{ID: folder.ID, Name: folder.Name, CreatedAt: folder.CreatedAt}
}

func toMailFolderResponses(folders []*domain.MailFolder) []MailFolderResponse {
	responses := make([]MailFolderResponse, 0, len(folders))
	for _, folder := range folders {
		responses = append(responses, toMailFolderResponse(folder))
	}
	return responses
}

func toMailLabelResponse(label *domain.MailLabel) MailLabelResponse {
	return MailLabelResponse{ID: label.ID, Name: label.Name, Color: string(label.Color), CreatedAt: label.CreatedAt}
}

func toMailLabelResponses(labels []*domain.MailLabel) []MailLabelResponse {
	responses := make([]MailLabelResponse, 0, len(labels))
	for _, label := range labels {
		responses = append(responses, toMailLabelResponse(label))
	}
	return responses
}

// MailboxDomainResponse describes where a user may create addresses.
type MailboxDomainResponse struct {
	Domain string `json:"domain"`
	// Kind is "shared" for the instance's domain, usable by every organization, or
	// "organization" for a verified domain the organization connected.
	Kind string `json:"kind"`
	// Default is true on the one domain new mailboxes use unless another is picked.
	Default      bool `json:"default"`
	MaxMailboxes int  `json:"max_mailboxes"`
	// Provider is the outbound transport: "cloudflare" delivers, "log" only records.
	Provider string `json:"provider"`
	// InboundEnabled tells whether the API accepts signed deliveries from the mail edge.
	InboundEnabled bool `json:"inbound_enabled"`
	// DailySendLimit is the personal lane limit; the broadcast and transactional lanes have
	// their own, each counted separately per organization over a rolling 24 hours.
	DailySendLimit          int `json:"daily_send_limit"`
	DailyBroadcastLimit     int `json:"daily_broadcast_limit"`
	DailyTransactionalLimit int `json:"daily_transactional_limit"`
	// TransactionalEnabled tells whether the instance accepts transactional messages.
	TransactionalEnabled bool `json:"transactional_enabled"`
	// TransactionalRecipientLimitPerMinute and TransactionalKeyLimitPerSecond are the
	// transactional rate limits.
	TransactionalRecipientLimitPerMinute int `json:"transactional_recipient_limit_per_minute"`
	TransactionalKeyLimitPerSecond       int `json:"transactional_key_limit_per_second"`
	// SimulatorDomain is the domain whose addresses transactional mail simulates.
	SimulatorDomain string `json:"simulator_domain"`
	// BroadcastsEnabled tells whether broadcasts can be sent: unsubscribe links need the inbound
	// secret and MAILBOX_PUBLIC_URL.
	BroadcastsEnabled bool `json:"broadcasts_enabled"`
	// CustomDomainsEnabled tells whether owners and admins may connect their own domains.
	CustomDomainsEnabled bool `json:"custom_domains_enabled"`
	// CustomDomainMode tells how a newly connected domain is onboarded: cloudflare (Zmail manages
	// its DNS in Cloudflare), own_dns (the organization publishes the records at its own DNS host,
	// verified through Amazon SES), or none when custom domains are off.
	CustomDomainMode string `json:"custom_domain_mode"`
}

// MailLogEntryResponse is one row of the cross-mailbox log: the delivery fields of a summary with
// the owning mailbox's address. The log's contract has no organize fields (placement, folders,
// labels, stars, threads, trash), so they are left out rather than embedded with the summary.
type MailLogEntryResponse struct {
	ID              uint                `json:"id"`
	MailboxID       uint                `json:"mailbox_id"`
	MailboxAddress  string              `json:"mailbox_address"`
	Direction       string              `json:"direction"`
	Status          string              `json:"status"`
	From            MailAddressResponse `json:"from"`
	To              []string            `json:"to"`
	Cc              []string            `json:"cc"`
	Subject         string              `json:"subject"`
	Read            bool                `json:"read"`
	FailureCode     string              `json:"failure_code"`
	QueuedReason    *string             `json:"queued_reason"`
	LastEvent       string              `json:"last_event"`
	TemplateID      *uint               `json:"template_id"`
	AttachmentCount int                 `json:"attachment_count"`
	Source          string              `json:"source"`
	CreatedAt       time.Time           `json:"created_at"`
}

// MailDayStatsResponse counts one UTC day.
type MailDayStatsResponse struct {
	Day      string `json:"day"`
	Sent     int    `json:"sent"`
	Failed   int    `json:"failed"`
	Received int    `json:"received"`
}

func toMailLogEntries(messages []*domain.MailMessage) []MailLogEntryResponse {
	entries := make([]MailLogEntryResponse, 0, len(messages))
	for _, message := range messages {
		summary := toMailMessageSummary(message)
		entries = append(entries, MailLogEntryResponse{
			ID:              summary.ID,
			MailboxID:       summary.MailboxID,
			MailboxAddress:  message.MailboxAddress,
			Direction:       summary.Direction,
			Status:          summary.Status,
			From:            summary.From,
			To:              summary.To,
			Cc:              summary.Cc,
			Subject:         summary.Subject,
			Read:            summary.Read,
			FailureCode:     summary.FailureCode,
			QueuedReason:    summary.QueuedReason,
			LastEvent:       summary.LastEvent,
			TemplateID:      summary.TemplateID,
			AttachmentCount: summary.AttachmentCount,
			Source:          summary.Source,
			CreatedAt:       summary.CreatedAt,
		})
	}
	return entries
}

func toMailDayStats(stats []domain.MailDayStats) []MailDayStatsResponse {
	days := make([]MailDayStatsResponse, 0, len(stats))
	for _, day := range stats {
		days = append(days, MailDayStatsResponse{
			Day:      day.Day.Format("2006-01-02"),
			Sent:     day.Sent,
			Failed:   day.Failed,
			Received: day.Received,
		})
	}
	return days
}

// MailboxResponse is the public shape of a mailbox, as the requesting viewer sees it.
type MailboxResponse struct {
	ID          uint   `json:"id"`
	Address     string `json:"address"`
	DisplayName string `json:"display_name"`
	// Type is "personal" or "shared".
	Type string `json:"type"`
	// Origin is "zmail", or "connected" for read-only copies of an outside account.
	Origin string `json:"origin"`
	// OwnerUserID is the owner of a personal mailbox; null for a shared one.
	OwnerUserID *uint `json:"owner_user_id"`
	// AwaitingHandover is true when the owner of a Zmail personal mailbox left the organization.
	AwaitingHandover bool `json:"awaiting_handover"`
	// SealedBefore hides every message created before it; null when never sealed.
	SealedBefore    *time.Time `json:"sealed_before"`
	WebhooksEnabled bool       `json:"webhooks_enabled"`
	// Access is what the viewer may do with the mailbox.
	Access MailboxAccessResponse `json:"access"`
	// UnreadCount counts unread inbound messages; 0 for a viewer who may not read the mailbox.
	UnreadCount int `json:"unread_count"`
	// RoleID is the mail role the mailbox belongs to; null when it has none.
	RoleID *uint `json:"role_id"`
	// AITriageEnabled queues the mailbox's inbound mail for AI triage when the organization's
	// switch is on too.
	AITriageEnabled bool      `json:"ai_triage_enabled"`
	CreatedAt       time.Time `json:"created_at"`
}

// MailboxAccessResponse is the viewer's capabilities on one mailbox.
type MailboxAccessResponse struct {
	View          bool `json:"view"`
	Send          bool `json:"send"`
	ManageMembers bool `json:"manage_members"`
	Administer    bool `json:"administer"`
	SeeHistory    bool `json:"see_history"`
	Organize      bool `json:"organize"`
}

// MailAddressResponse is one sender with an optional display name.
type MailAddressResponse struct {
	Address string `json:"address"`
	Name    string `json:"name"`
}

// MailMessageSummaryResponse is the listing shape of a message; it carries no body.
type MailMessageSummaryResponse struct {
	ID          uint                `json:"id"`
	MailboxID   uint                `json:"mailbox_id"`
	Direction   string              `json:"direction"`
	Status      string              `json:"status"`
	From        MailAddressResponse `json:"from"`
	To          []string            `json:"to"`
	Cc          []string            `json:"cc"`
	Subject     string              `json:"subject"`
	Read        bool                `json:"read"`
	FailureCode string              `json:"failure_code"`
	// QueuedReason is "send_limit" or "scheduled" while the message waits to send, and null otherwise.
	QueuedReason *string    `json:"queued_reason"`
	ScheduledAt  *time.Time `json:"scheduled_at,omitempty"`
	SnoozedUntil *time.Time `json:"snoozed_until,omitempty"`
	// LastEvent summarizes the delivery events of an outbound message; empty when there are none.
	LastEvent string `json:"last_event"`
	// TemplateID names the template the message was rendered from; null when none was used.
	TemplateID *uint `json:"template_id"`
	// AttachmentCount is how many files the message has; the detail lists them.
	AttachmentCount int `json:"attachment_count"`
	// Source is where the message came from: zmail, or gmail/outlook for a synced copy.
	Source string `json:"source"`
	// Placement, FolderID, LabelIDs, and TrashedAt are shared by everyone with access; Starred is
	// the viewer's own.
	Placement string     `json:"placement"`
	FolderID  *uint      `json:"folder_id"`
	LabelIDs  []uint     `json:"label_ids"`
	Starred   bool       `json:"starred"`
	ThreadID  uint       `json:"thread_id"`
	TrashedAt *time.Time `json:"trashed_at"`
	CreatedAt time.Time  `json:"created_at"`
	// Thread summarizes the message's thread in the listed view; only group=thread sets it.
	Thread *MailThreadSummaryResponse `json:"thread,omitempty"`
}

// MailThreadSummaryResponse is the thread of a listed message in the listed view.
type MailThreadSummaryResponse struct {
	MessageCount int    `json:"message_count"`
	MessageIDs   []uint `json:"message_ids"`
	Unread       bool   `json:"unread"`
	Starred      bool   `json:"starred"`
	LabelIDs     []uint `json:"label_ids"`
}

func toMailThreadSummaryResponse(thread *domain.MailThreadInfo) *MailThreadSummaryResponse {
	if thread == nil {
		return nil
	}
	ids, labelIDs := thread.MessageIDs, thread.LabelIDs
	if ids == nil {
		ids = []uint{}
	}
	if labelIDs == nil {
		labelIDs = []uint{}
	}
	return &MailThreadSummaryResponse{
		MessageCount: thread.MessageCount, MessageIDs: ids,
		Unread: thread.Unread, Starred: thread.Starred, LabelIDs: labelIDs,
	}
}

// MailMessageCountsResponse is the caller's counts for a mailbox's navigation.
type MailMessageCountsResponse struct {
	Placements MailPlacementCountsResponse `json:"placements"`
	Folders    []MailFolderCountResponse   `json:"folders"`
	Starred    int                         `json:"starred"`
}

// MailPlacementCountsResponse counts unread inbound messages in the Inbox and the archive.
type MailPlacementCountsResponse struct {
	DefaultInboundUnread int `json:"default_inbound_unread"`
	ArchiveUnread        int `json:"archive_unread"`
}

// MailFolderCountResponse counts unread inbound messages in one folder.
type MailFolderCountResponse struct {
	FolderID uint `json:"folder_id"`
	Unread   int  `json:"unread"`
}

func toMailMessageCountsResponse(counts domain.MailMessageCounts) MailMessageCountsResponse {
	folders := make([]MailFolderCountResponse, 0, len(counts.Folders))
	for _, folder := range counts.Folders {
		folders = append(folders, MailFolderCountResponse{FolderID: folder.FolderID, Unread: folder.Unread})
	}
	return MailMessageCountsResponse{
		Placements: MailPlacementCountsResponse{
			DefaultInboundUnread: counts.DefaultInboundUnread, ArchiveUnread: counts.ArchiveUnread,
		},
		Folders: folders,
		Starred: counts.Starred,
	}
}

// MailMessageResponse is the full shape of a message.
type MailMessageResponse struct {
	MailMessageSummaryResponse
	TextBody string `json:"text_body"`
	HTMLBody string `json:"html_body"`
	// SecretsMasked is true when codes or sign-in links of an inbound message were masked; the
	// reveal endpoint returns the original.
	SecretsMasked bool   `json:"secrets_masked"`
	MessageID     string `json:"message_id"`
	InReplyTo     string `json:"in_reply_to"`
	// Events is the delivery history of an outbound message, oldest first.
	Events []MailEventResponse `json:"events"`
	// Attachments lists the files of the message without their content.
	Attachments []MailAttachmentResponse `json:"attachments"`
	// Bcc are the blind copies of an outbound message, present only for the member who sent it.
	Bcc []string `json:"bcc,omitempty"`
}

// MailAttachmentResponse describes one attached file. The content is downloaded separately.
type MailAttachmentResponse struct {
	ID          uint   `json:"id"`
	Filename    string `json:"filename"`
	ContentType string `json:"content_type"`
	Size        int    `json:"size"`
}

func toMailAttachmentResponses(attachments []domain.MailAttachment) []MailAttachmentResponse {
	responses := make([]MailAttachmentResponse, 0, len(attachments))
	for _, attachment := range attachments {
		responses = append(responses, MailAttachmentResponse{
			ID:          attachment.ID,
			Filename:    attachment.Filename,
			ContentType: attachment.ContentType,
			Size:        attachment.Size,
		})
	}
	return responses
}

// MailEventResponse is one delivery step of a message.
type MailEventResponse struct {
	Type       string    `json:"type"`
	Recipient  string    `json:"recipient"`
	Detail     string    `json:"detail"`
	OccurredAt time.Time `json:"occurred_at"`
}

// DeliveryEventResponse acknowledges one provider event from the mail edge.
type DeliveryEventResponse struct {
	MessageID uint `json:"message_id"`
	// MessageKind is mailbox or transactional: the table MessageID belongs to.
	MessageKind string `json:"message_kind"`
	Type        string `json:"type"`
	Duplicate   bool   `json:"duplicate"`
}

// SESDeliveryEventResponse acknowledges one verified Amazon SNS notification for SES events.
type SESDeliveryEventResponse struct {
	Type       string `json:"type"`
	Confirmed  bool   `json:"confirmed"`
	EventType  string `json:"event_type"`
	Recorded   int    `json:"recorded"`
	Duplicates int    `json:"duplicates"`
	Unmatched  int    `json:"unmatched"`
}

func toMailEventResponses(events []domain.MailEvent) []MailEventResponse {
	responses := make([]MailEventResponse, 0, len(events))
	for _, event := range events {
		responses = append(responses, MailEventResponse{
			Type:       string(event.Type),
			Recipient:  event.Recipient,
			Detail:     event.Detail,
			OccurredAt: event.OccurredAt,
		})
	}
	return responses
}

// InboundMailResponse acknowledges one delivery from the mail edge.
type InboundMailResponse struct {
	ID        uint `json:"id"`
	Duplicate bool `json:"duplicate"`
}

func toMailboxResponse(mailbox *domain.Mailbox) *MailboxResponse {
	if mailbox == nil {
		return nil
	}
	return &MailboxResponse{
		ID:               mailbox.ID,
		Address:          mailbox.Address,
		DisplayName:      mailbox.DisplayName,
		Type:             string(mailbox.Type),
		Origin:           string(mailboxOriginOf(string(mailbox.Origin))),
		OwnerUserID:      mailbox.OwnerUserID,
		AwaitingHandover: mailbox.AwaitingHandover(),
		SealedBefore:     mailbox.SealedBefore,
		WebhooksEnabled:  mailbox.WebhooksEnabled,
		Access:           MailboxAccessResponse(mailbox.Access),
		UnreadCount:      mailbox.UnreadCount,
		RoleID:           mailbox.RoleID,
		AITriageEnabled:  mailbox.AITriageEnabled,
		CreatedAt:        mailbox.CreatedAt,
	}
}

func toMailboxResponses(mailboxes []*domain.Mailbox) []*MailboxResponse {
	responses := make([]*MailboxResponse, 0, len(mailboxes))
	for _, mailbox := range mailboxes {
		responses = append(responses, toMailboxResponse(mailbox))
	}
	return responses
}

// sourceOf reads an unset source as Zmail's own mail.
func sourceOf(message *domain.MailMessage) domain.MailSource {
	if message.Source == "" {
		return domain.MailSourceZmail
	}
	return message.Source
}

func toMailMessageSummary(message *domain.MailMessage) MailMessageSummaryResponse {
	to, cc := message.To, message.Cc
	if to == nil {
		to = []string{}
	}
	if cc == nil {
		cc = []string{}
	}
	labelIDs := message.LabelIDs
	if labelIDs == nil {
		labelIDs = []uint{}
	}
	return MailMessageSummaryResponse{
		ID:              message.ID,
		MailboxID:       message.MailboxID,
		Direction:       string(message.Direction),
		Status:          string(message.Status),
		From:            MailAddressResponse{Address: message.FromAddress, Name: message.FromName},
		To:              to,
		Cc:              cc,
		Subject:         maskedSubject(message),
		Read:            message.Read,
		FailureCode:     message.FailureCode,
		QueuedReason:    queuedReasonOf(message),
		ScheduledAt:     message.ScheduledAt,
		SnoozedUntil:    message.SnoozedUntil,
		LastEvent:       string(message.LastEvent),
		AttachmentCount: message.AttachmentCount,
		Source:          string(sourceOf(message)),
		TemplateID:      templateIDOf(message),
		Placement:       string(placementOrDefault(message.Placement)),
		FolderID:        folderIDOf(message),
		LabelIDs:        labelIDs,
		Starred:         message.Starred,
		ThreadID:        threadIDOf(message),
		TrashedAt:       trashedAtOf(message),
		CreatedAt:       message.CreatedAt,
		Thread:          toMailThreadSummaryResponse(message.Thread),
	}
}

func placementOrDefault(placement domain.MailPlacement) domain.MailPlacement {
	if placement == "" {
		return domain.MailPlacementDefault
	}
	return placement
}

// folderIDOf is the folder only while the message is in one.
func folderIDOf(message *domain.MailMessage) *uint {
	if message.Placement != domain.MailPlacementFolder {
		return nil
	}
	return message.FolderID
}

// trashedAtOf is the trash time only while the message is in the trash.
func trashedAtOf(message *domain.MailMessage) *time.Time {
	if message.Placement != domain.MailPlacementTrash {
		return nil
	}
	return message.TrashedAt
}

// threadIDOf falls back to the message's own id, which is the thread a message starts.
func threadIDOf(message *domain.MailMessage) uint {
	if message.ThreadID == 0 {
		return message.ID
	}
	return message.ThreadID
}

func queuedReasonOf(message *domain.MailMessage) *string {
	if message.QueuedReason == "" {
		return nil
	}
	reason := message.QueuedReason
	return &reason
}

func toMailMessageSummaries(messages []*domain.MailMessage) []MailMessageSummaryResponse {
	responses := make([]MailMessageSummaryResponse, 0, len(messages))
	for _, message := range messages {
		responses = append(responses, toMailMessageSummary(message))
	}
	return responses
}

func toMailMessageResponse(message *domain.MailMessage) *MailMessageResponse {
	if message == nil {
		return nil
	}
	sanitized := *message
	sanitized.HTMLBody = sanitizeMailHTML(message.HTMLBody)
	response := toRevealedMailMessageResponse(&sanitized)
	content := maskInboundSecrets(&sanitized)
	response.Subject = content.Subject
	response.TextBody = content.TextBody
	response.HTMLBody = content.HTMLBody
	response.SecretsMasked = content.Masked
	return response
}

// toRevealedMailMessageResponse is the full message with nothing masked; only the reveal endpoint
// returns it.
func toRevealedMailMessageResponse(message *domain.MailMessage) *MailMessageResponse {
	if message == nil {
		return nil
	}
	summary := toMailMessageSummary(message)
	summary.Subject = message.Subject
	return &MailMessageResponse{
		MailMessageSummaryResponse: summary,
		TextBody:                   message.TextBody,
		HTMLBody:                   sanitizeMailHTML(message.HTMLBody),
		MessageID:                  rfcMessageIDOf(message),
		InReplyTo:                  message.InReplyTo,
		Events:                     toMailEventResponses(message.Events),
		Attachments:                toMailAttachmentResponses(message.Attachments),
		// The service leaves blind copies only on what the viewer sent.
		Bcc: message.Bcc,
	}
}

// rfcMessageIDOf is the RFC 5322 Message-ID a client can reply to. An outbound message's
// MessageID is the provider's id, so it never stands in for the one Zmail generated.
func rfcMessageIDOf(message *domain.MailMessage) string {
	if message.RFCMessageID != "" || message.Direction == domain.MailDirectionOutbound {
		return message.RFCMessageID
	}
	return message.MessageID
}

func templateIDOf(message *domain.MailMessage) *uint {
	if message.TemplateID == 0 {
		return nil
	}
	id := message.TemplateID
	return &id
}

// InboxItemResponse is a unified inbox row: the single-mailbox listing item with the owning
// mailbox's address, its mail role, and a short text snippet.
type InboxItemResponse struct {
	MailMessageSummaryResponse
	MailboxAddress string `json:"mailbox_address"`
	// RoleID is the mailbox's mail role now; null when it has none.
	RoleID  *uint  `json:"role_id"`
	Snippet string `json:"snippet"`
	// Triage is the AI triage result; null without one or with the organization's AI triage off.
	Triage *MailTriageResponse `json:"triage"`
}

func toInboxItemResponses(items []InboxItem) []InboxItemResponse {
	responses := make([]InboxItemResponse, 0, len(items))
	for _, item := range items {
		responses = append(responses, InboxItemResponse{
			MailMessageSummaryResponse: toMailMessageSummary(item.Message),
			MailboxAddress:             item.Message.MailboxAddress,
			RoleID:                     item.RoleID,
			Snippet:                    item.Snippet,
			Triage:                     toMailTriageResponse(item.Triage),
		})
	}
	return responses
}

// InboxCountsResponse is the caller's own counts over the mailboxes they may read.
type InboxCountsResponse struct {
	Views           InboxViewCountsResponse     `json:"views"`
	Roles           []InboxRoleCountResponse    `json:"roles"`
	UngroupedUnread int                         `json:"ungrouped_unread"`
	Mailboxes       []InboxMailboxCountResponse `json:"mailboxes"`
	TodayStartsAt   time.Time                   `json:"today_starts_at"`
	TodayEndsAt     time.Time                   `json:"today_ends_at"`
	// Triage counts unread Inbox mail per AI triage category; null with the organization's AI
	// triage off, and then the Web shows no triage tabs.
	Triage *InboxTriageCountsResponse `json:"triage"`
}

// InboxTriageCountsResponse counts unread Inbox mail per AI triage category.
type InboxTriageCountsResponse struct {
	Reply    int `json:"reply"`
	Deadline int `json:"deadline"`
	FYI      int `json:"fyi"`
	Review   int `json:"review"`
}

// InboxViewCountsResponse counts the unified inbox views.
type InboxViewCountsResponse struct {
	AllUnread   int `json:"all_unread"`
	Today       int `json:"today"`
	TodayUnread int `json:"today_unread"`
	Pending     int `json:"pending"`
	SentWaiting int `json:"sent_waiting"`
	Snoozed     int `json:"snoozed"`
}

// InboxRoleCountResponse is the unread Inbox mail of one mail role's readable mailboxes.
type InboxRoleCountResponse struct {
	RoleID uint `json:"role_id"`
	Unread int  `json:"unread"`
}

// InboxMailboxCountResponse is the unread Inbox mail of one readable mailbox.
type InboxMailboxCountResponse struct {
	MailboxID uint `json:"mailbox_id"`
	Unread    int  `json:"unread"`
}

func toInboxCountsResponse(counts InboxCounts) InboxCountsResponse {
	roles := make([]InboxRoleCountResponse, 0, len(counts.Roles))
	for _, role := range counts.Roles {
		roles = append(roles, InboxRoleCountResponse(role))
	}
	mailboxes := make([]InboxMailboxCountResponse, 0, len(counts.Mailboxes))
	for _, mailbox := range counts.Mailboxes {
		mailboxes = append(mailboxes, InboxMailboxCountResponse(mailbox))
	}
	return InboxCountsResponse{
		Views: InboxViewCountsResponse{
			AllUnread: counts.AllUnread, Today: counts.Today, TodayUnread: counts.TodayUnread,
			Pending: counts.Pending, SentWaiting: counts.SentWaiting, Snoozed: counts.Snoozed,
		},
		Roles:           roles,
		UngroupedUnread: counts.UngroupedUnread,
		Mailboxes:       mailboxes,
		TodayStartsAt:   counts.TodayStartsAt.UTC(),
		TodayEndsAt:     counts.TodayEndsAt.UTC(),
		Triage:          toInboxTriageCountsResponse(counts.Triage),
	}
}

// TransactionalLogEntryResponse is a transactional message as the console log lists it: the
// masked recipient and subject, never the full recipient or the variables.
type TransactionalLogEntryResponse struct {
	ID             uint       `json:"id"`
	Mode           string     `json:"mode"`
	Simulated      bool       `json:"simulated"`
	Template       string     `json:"template"`
	ToMasked       string     `json:"to_masked"`
	Subject        string     `json:"subject"`
	Status         string     `json:"status"`
	QueuedReason   *string    `json:"queued_reason"`
	FailureCode    *string    `json:"failure_code"`
	LastEvent      *string    `json:"last_event"`
	IdempotencyKey *string    `json:"idempotency_key"`
	CreatedAt      time.Time  `json:"created_at"`
	SentAt         *time.Time `json:"sent_at"`
}

// TransactionalLogEntryDetailResponse adds the sender, the masked variables, and the events to
// a log entry. It still has no full recipient.
type TransactionalLogEntryDetailResponse struct {
	TransactionalLogEntryResponse
	From      TransactionalSenderResponse  `json:"from"`
	Variables map[string]string            `json:"variables"`
	Events    []TransactionalEventResponse `json:"events"`
}

// TransactionalLogMetaResponse is the meta of a log page.
type TransactionalLogMetaResponse struct {
	NextCursor *string `json:"next_cursor"`
	Total24h   int64   `json:"total_24h"`
}

func toTransactionalLogEntry(message *domain.TransactionalMessage) TransactionalLogEntryResponse {
	full := toTransactionalMessageResponse(message)
	return TransactionalLogEntryResponse{
		ID:             full.ID,
		Mode:           full.Mode,
		Simulated:      full.Simulated,
		Template:       full.Template,
		ToMasked:       full.ToMasked,
		Subject:        full.Subject,
		Status:         full.Status,
		QueuedReason:   full.QueuedReason,
		FailureCode:    full.FailureCode,
		LastEvent:      full.LastEvent,
		IdempotencyKey: full.IdempotencyKey,
		CreatedAt:      full.CreatedAt,
		SentAt:         full.SentAt,
	}
}

func toTransactionalLogEntries(messages []*domain.TransactionalMessage) []TransactionalLogEntryResponse {
	entries := make([]TransactionalLogEntryResponse, 0, len(messages))
	for _, message := range messages {
		entries = append(entries, toTransactionalLogEntry(message))
	}
	return entries
}

func toTransactionalLogEntryDetail(message *domain.TransactionalMessage) TransactionalLogEntryDetailResponse {
	full := toTransactionalMessageResponse(message)
	return TransactionalLogEntryDetailResponse{
		TransactionalLogEntryResponse: toTransactionalLogEntry(message),
		From:                          full.From,
		Variables:                     full.Variables,
		Events:                        full.Events,
	}
}

func toTransactionalLogMeta(page TransactionalLogPage) TransactionalLogMetaResponse {
	meta := TransactionalLogMetaResponse{Total24h: page.Total24h}
	if page.NextCursor != nil {
		cursor := strconv.FormatUint(uint64(*page.NextCursor), 10)
		meta.NextCursor = &cursor
	}
	return meta
}

// MailSendLaneUsageResponse is how full one send lane is.
type MailSendLaneUsageResponse struct {
	Lane    string `json:"lane"`
	Limit   int    `json:"limit"`
	Used    int64  `json:"used"`
	Waiting int64  `json:"waiting"`
}

// MailSendLaneUsageListResponse is the usage of every send lane over the rolling window.
type MailSendLaneUsageListResponse struct {
	Lanes       []MailSendLaneUsageResponse `json:"lanes"`
	WindowHours int                         `json:"window_hours"`
	ComputedAt  time.Time                   `json:"computed_at"`
}

func toMailSendLaneUsageList(lanes []SendLaneUsage, computedAt time.Time) MailSendLaneUsageListResponse {
	items := make([]MailSendLaneUsageResponse, 0, len(lanes))
	for _, lane := range lanes {
		items = append(items, MailSendLaneUsageResponse{
			Lane: string(lane.Lane), Limit: lane.Limit, Used: lane.Used, Waiting: lane.Waiting,
		})
	}
	return MailSendLaneUsageListResponse{Lanes: items, WindowHours: sendLaneWindowHours, ComputedAt: computedAt.UTC()}
}

// MailSuppressionResponse is one entry of the suppression list.
type MailSuppressionResponse struct {
	ID        uint      `json:"id"`
	Email     string    `json:"email"`
	Reason    string    `json:"reason"`
	Source    string    `json:"source"`
	CreatedAt time.Time `json:"created_at"`
}

// MailSuppressionPageMetaResponse is the meta of a suppression list page.
type MailSuppressionPageMetaResponse struct {
	NextCursor *string `json:"next_cursor"`
}

func toMailSuppressions(suppressions []domain.MailSuppression) []MailSuppressionResponse {
	items := make([]MailSuppressionResponse, 0, len(suppressions))
	for _, suppression := range suppressions {
		items = append(items, MailSuppressionResponse{
			ID: suppression.ID, Email: suppression.Email, Reason: suppression.Reason,
			Source: suppression.Source, CreatedAt: suppression.CreatedAt.UTC(),
		})
	}
	return items
}

func toMailSuppressionPageMeta(next *uint) MailSuppressionPageMetaResponse {
	if next == nil {
		return MailSuppressionPageMetaResponse{}
	}
	cursor := strconv.FormatUint(uint64(*next), 10)
	return MailSuppressionPageMetaResponse{NextCursor: &cursor}
}

// ListMailboxesRequest holds the query of GET /v1/mailboxes.
type ListMailboxesRequest struct {
	Scope string `form:"scope" binding:"omitempty,oneof=usable"`
}

// ListMailboxDirectoryRequest holds the query of GET /v1/mailbox-directory.
type ListMailboxDirectoryRequest struct {
	Type    string `form:"type" binding:"omitempty,oneof=shared personal"`
	Q       string `form:"q" binding:"max=120"`
	Cursor  string `form:"cursor"`
	PerPage int    `form:"per_page" binding:"omitempty,min=1,max=100"`
}

// MailboxDirectoryEntryResponse is one directory row: mailbox metadata and counts, never mail.
type MailboxDirectoryEntryResponse struct {
	ID               uint      `json:"id"`
	Address          string    `json:"address"`
	DisplayName      string    `json:"display_name"`
	Type             string    `json:"type"`
	OwnerUserID      *uint     `json:"owner_user_id"`
	AwaitingHandover bool      `json:"awaiting_handover"`
	CreatedAt        time.Time `json:"created_at"`
	MemberCount      int       `json:"member_count"`
	SentLast24h      int64     `json:"sent_last_24h"`
}

func toMailboxDirectoryEntryResponse(entry *domain.MailboxDirectoryEntry) MailboxDirectoryEntryResponse {
	mailbox := entry.Mailbox
	return MailboxDirectoryEntryResponse{
		ID:               mailbox.ID,
		Address:          mailbox.Address,
		DisplayName:      mailbox.DisplayName,
		Type:             string(mailbox.Type),
		OwnerUserID:      mailbox.OwnerUserID,
		AwaitingHandover: mailbox.AwaitingHandover(),
		CreatedAt:        mailbox.CreatedAt,
		MemberCount:      entry.MemberCount,
		SentLast24h:      entry.SentLast24h,
	}
}

// UpdateMailboxRequest is the body of PUT /v1/mailboxes/:mailbox_id.
type UpdateMailboxRequest struct {
	// DisplayName is required; an empty string clears it.
	DisplayName *string `json:"display_name" binding:"required"`
}
