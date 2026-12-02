package operatorcommands

import infracommands "github.com/fastagi/zmail/api/internal/infra/console/commands"

// Manifest returns business-aware operator commands assembled outside infrastructure packages.
func Manifest() infracommands.Manifest {
	return infracommands.NewManifest(
		"operator",
		infracommands.Registration{Command: NewSettingListCommand()},
		infracommands.Registration{Command: NewSettingSetCommand()},
		infracommands.Registration{Command: NewSettingResetCommand()},
		infracommands.Registration{Command: NewAuthenticationSessionPruneCommand()},
		infracommands.Registration{Command: NewAuditPruneCommand()},
		infracommands.Registration{Command: NewUsageListCommand()},
		infracommands.Registration{Command: NewUsageRecordCommand()},
		infracommands.Registration{Command: NewUsageConsumeCommand()},
		infracommands.Registration{Command: NewUsageQuotaSetCommand()},
		infracommands.Registration{Command: NewUsageQuotaResetCommand()},
		infracommands.Registration{Command: NewUsagePruneCommand()},
		infracommands.Registration{Command: NewWebhookWorkCommand()},
		infracommands.Registration{Command: NewWebhookPublishTestCommand()},
		infracommands.Registration{Command: NewWebhookReplayCommand()},
		infracommands.Registration{Command: NewWebhookPruneCommand()},
		infracommands.Registration{Command: NewMailBroadcastWorkCommand()},
		infracommands.Registration{Command: NewMailZoneWorkCommand()},
		infracommands.Registration{Command: NewMailTriageWorkCommand()},
		infracommands.Registration{Command: NewMailExternalSyncCommand()},
		infracommands.Registration{Command: NewMailAgentEventsPruneCommand()},
		infracommands.Registration{Command: NewMailGatewayCommand()},
		infracommands.Registration{Command: NewMailZoneReleaseCommand()},
		infracommands.Registration{Command: NewMailboxImportCommand()},
		infracommands.Registration{Command: NewOrganizationShowCommand()},
		infracommands.Registration{Command: NewOrganizationGrantAdminCommand()},
		infracommands.Registration{Command: NewOperatorGrantCommand()},
		infracommands.Registration{Command: NewOperatorRevokeCommand()},
		infracommands.Registration{Command: NewOperatorListCommand()},
		infracommands.Registration{Command: NewUserProvisionCommand()},
		infracommands.Registration{Command: NewBackupRunCommand()},
		infracommands.Registration{Command: NewBackupWorkCommand()},
		infracommands.Registration{Command: NewBackupListCommand()},
		infracommands.Registration{Command: NewBackupRestoreCommand()},
	)
}
