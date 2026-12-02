package config

import (
	"strings"
	"testing"
)

func TestMailboxConfig_SESResolvedAndConfigured(t *testing.T) {
	raw := MailboxConfig{
		SESRegion:           " US-East-1 ",
		SESAccessKeyID:      " AKIAEXAMPLEKEY ",
		SESSecretAccessKey:  " secret-example-value ",
		SESSessionToken:     " session-token ",
		SESConfigurationSet: " zmail-prod_1 ",
		SESEndpoint:         " https://email.us-east-1.amazonaws.com/// ",
		SESSNSTopicARN:      " arn:aws:sns:us-east-1:123456789012:zmail-ses-events ",
	}
	resolved := raw.Resolved(true)
	if !resolved.SESConfigured() {
		t.Fatalf("SESConfigured() = false; want true")
	}
	if resolved.SESRegion != "us-east-1" {
		t.Fatalf("SESRegion = %q; want us-east-1", resolved.SESRegion)
	}
	if resolved.SESAccessKeyID != "AKIAEXAMPLEKEY" {
		t.Fatalf("SESAccessKeyID = %q", resolved.SESAccessKeyID)
	}
	if resolved.SESSecretAccessKey != "secret-example-value" {
		t.Fatalf("SESSecretAccessKey = %q", resolved.SESSecretAccessKey)
	}
	if resolved.SESSessionToken != "session-token" {
		t.Fatalf("SESSessionToken = %q", resolved.SESSessionToken)
	}
	if resolved.SESConfigurationSet != "zmail-prod_1" {
		t.Fatalf("SESConfigurationSet = %q", resolved.SESConfigurationSet)
	}
	if resolved.SESEndpoint != "https://email.us-east-1.amazonaws.com" {
		t.Fatalf("SESEndpoint = %q", resolved.SESEndpoint)
	}
	if resolved.SESSNSTopicARN != "arn:aws:sns:us-east-1:123456789012:zmail-ses-events" {
		t.Fatalf("SESSNSTopicARN = %q", resolved.SESSNSTopicARN)
	}

	if (MailboxConfig{}).SESConfigured() {
		t.Fatalf("empty MailboxConfig.SESConfigured() = true; want false")
	}
	if (MailboxConfig{SESRegion: "us-east-1", SESAccessKeyID: "AKIA"}).SESConfigured() {
		t.Fatalf("missing secret SESConfigured() = true; want false")
	}
}

func TestValidate_MailboxSESPolicy(t *testing.T) {
	selected := func(environment string) *Config {
		cfg := baseValidConfig(environment)
		cfg.Starters.Optional = []string{StarterMailbox}
		cfg.Mailbox = MailboxConfig{
			Domain:             "mail.example.com",
			Provider:           MailboxProviderSES,
			SESRegion:          "us-east-1",
			SESAccessKeyID:     "AKIAEXAMPLEKEY",
			SESSecretAccessKey: "secret-example-value",
			RequestTimeout:     DefaultMailboxRequestTimeout,
			DailySendLimit:     DefaultMailboxDailySendLimit,
			MaxPerOrganization: DefaultMailboxMaxPerOrganization,
		}
		return cfg
	}

	tests := []struct {
		name        string
		environment string
		edit        func(*Config)
		wantErr     string
	}{
		{
			name:        "valid production ses primary",
			environment: "production",
		},
		{
			name:        "valid production ses with all optional fields",
			environment: "production",
			edit: func(cfg *Config) {
				cfg.Mailbox.SESSessionToken = "temp-token"
				cfg.Mailbox.SESConfigurationSet = "zmail_prod-01"
				cfg.Mailbox.SESEndpoint = "https://email.us-west-2.amazonaws.com/"
				cfg.Mailbox.SESSNSTopicARN = "arn:aws:sns:us-east-1:123456789012:zmail-ses.events"
			},
		},
		{
			name:        "valid govcloud and china topic ARN",
			environment: "production",
			edit: func(cfg *Config) {
				cfg.Mailbox.SESRegion = "us-gov-west-1"
				cfg.Mailbox.SESSNSTopicARN = "arn:aws-us-gov:sns:us-gov-west-1:123456789012:ses-events"
			},
		},
		{
			name:        "ses primary missing credentials fails",
			environment: "production",
			edit: func(cfg *Config) {
				cfg.Mailbox.SESRegion, cfg.Mailbox.SESAccessKeyID, cfg.Mailbox.SESSecretAccessKey = "", "", ""
			},
			wantErr: "MAILBOX_SES_REGION",
		},
		{
			name:        "ses primary missing secret fails",
			environment: "development",
			edit: func(cfg *Config) {
				cfg.Mailbox.SESSecretAccessKey = ""
			},
			wantErr: "MAILBOX_SES_SECRET_ACCESS_KEY",
		},
		{
			name:        "partial ses credentials alongside cloudflare fails",
			environment: "production",
			edit: func(cfg *Config) {
				cfg.Mailbox.Provider = MailboxProviderCloudflare
				cfg.Mailbox.CloudflareAccountID = "acct"
				cfg.Mailbox.CloudflareAPIToken = "token"
				cfg.Mailbox.SESRegion = "us-east-1"
				cfg.Mailbox.SESAccessKeyID = "AKIAEXAMPLEKEY"
				cfg.Mailbox.SESSecretAccessKey = ""
			},
			wantErr: "MAILBOX_SES_REGION",
		},
		{
			name:        "partial ses credentials alongside log fails",
			environment: "development",
			edit: func(cfg *Config) {
				cfg.Mailbox.Provider = MailboxProviderLog
				cfg.Mailbox.SESRegion = "us-east-1"
				cfg.Mailbox.SESAccessKeyID = ""
				cfg.Mailbox.SESSecretAccessKey = ""
			},
			wantErr: "MAILBOX_SES_REGION",
		},
		{
			name:        "complete ses credentials alongside cloudflare succeeds",
			environment: "production",
			edit: func(cfg *Config) {
				cfg.Mailbox.Provider = MailboxProviderCloudflare
				cfg.Mailbox.CloudflareAccountID = "acct"
				cfg.Mailbox.CloudflareAPIToken = "token"
			},
		},
		{
			name:        "invalid ses region",
			environment: "production",
			edit: func(cfg *Config) {
				cfg.Mailbox.SESRegion = "invalid_region"
			},
			wantErr: "MAILBOX_SES_REGION",
		},
		{
			name:        "invalid ses configuration set characters",
			environment: "production",
			edit: func(cfg *Config) {
				cfg.Mailbox.SESConfigurationSet = "bad config!"
			},
			wantErr: "MAILBOX_SES_CONFIGURATION_SET",
		},
		{
			name:        "ses configuration set too long",
			environment: "production",
			edit: func(cfg *Config) {
				cfg.Mailbox.SESConfigurationSet = strings.Repeat("a", 65)
			},
			wantErr: "MAILBOX_SES_CONFIGURATION_SET",
		},
		{
			name:        "production rejects http ses endpoint",
			environment: "production",
			edit: func(cfg *Config) {
				cfg.Mailbox.SESEndpoint = "http://localhost:4566"
			},
			wantErr: "MAILBOX_SES_ENDPOINT",
		},
		{
			name:        "development allows http ses endpoint",
			environment: "development",
			edit: func(cfg *Config) {
				cfg.Mailbox.SESEndpoint = "http://127.0.0.1:4566"
			},
		},
		{
			name:        "ses endpoint rejects credentials",
			environment: "development",
			edit: func(cfg *Config) {
				cfg.Mailbox.SESEndpoint = "https://user:pass@email.us-east-1.amazonaws.com"
			},
			wantErr: "MAILBOX_SES_ENDPOINT",
		},
		{
			name:        "ses endpoint rejects query",
			environment: "development",
			edit: func(cfg *Config) {
				cfg.Mailbox.SESEndpoint = "https://email.us-east-1.amazonaws.com?x=1"
			},
			wantErr: "MAILBOX_SES_ENDPOINT",
		},
		{
			name:        "ses endpoint rejects fragment",
			environment: "development",
			edit: func(cfg *Config) {
				cfg.Mailbox.SESEndpoint = "https://email.us-east-1.amazonaws.com#frag"
			},
			wantErr: "MAILBOX_SES_ENDPOINT",
		},
		{
			name:        "ses endpoint rejects missing host",
			environment: "development",
			edit: func(cfg *Config) {
				cfg.Mailbox.SESEndpoint = "https:///path"
			},
			wantErr: "MAILBOX_SES_ENDPOINT",
		},
		{
			name:        "invalid sns topic arn",
			environment: "production",
			edit: func(cfg *Config) {
				cfg.Mailbox.SESSNSTopicARN = "arn:aws:sqs:us-east-1:123456789012:not-sns"
			},
			wantErr: "MAILBOX_SES_SNS_TOPIC_ARN",
		},
		{
			name:        "invalid sns topic arn account digits",
			environment: "production",
			edit: func(cfg *Config) {
				cfg.Mailbox.SESSNSTopicARN = "arn:aws:sns:us-east-1:12345:short-account"
			},
			wantErr: "MAILBOX_SES_SNS_TOPIC_ARN",
		},
	}

	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			cfg := selected(tc.environment)
			if tc.edit != nil {
				tc.edit(cfg)
			}
			err := validate(cfg)
			if tc.wantErr == "" {
				if err != nil {
					t.Fatalf("validate() unexpected error: %v", err)
				}
				return
			}
			if err == nil || !strings.Contains(err.Error(), tc.wantErr) {
				t.Fatalf("validate() = %v; want error containing %q", err, tc.wantErr)
			}
		})
	}
}
