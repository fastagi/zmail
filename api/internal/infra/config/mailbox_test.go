package config

import (
	"slices"
	"strings"
	"testing"
	"time"
)

func validMailboxConfigBase(production bool) MailboxConfig {
	cfg := MailboxConfig{
		Domain:             "zmail.im",
		Provider:           MailboxProviderLog,
		RequestTimeout:     15 * time.Second,
		DailySendLimit:     200,
		MaxPerOrganization: 50,
	}
	if production {
		cfg.Provider = MailboxProviderCloudflare
		cfg.CloudflareAccountID = "acct-123"
		cfg.CloudflareAPIToken = "token-123"
	}
	return cfg
}

func validMailboxSESOwnDNSConfig(production bool) MailboxConfig {
	cfg := validMailboxConfigBase(production)
	cfg.SESOwnDNSEnabled = true
	cfg.SESRegion = "us-east-1"
	cfg.SESInboundBucket = "zmail-ses-inbound"
	cfg.SESInboundQueueURL = "https://sqs.us-east-1.amazonaws.com/123456789012/zmail-inbound"
	return cfg
}

func TestMailboxConfigSESOwnDNSDefaultOffPreservesExistingBehavior(t *testing.T) {
	dev := validMailboxConfigBase(false)
	if dev.SESOwnDNSEnabled {
		t.Fatal("SESOwnDNSEnabled should default to false")
	}
	if err := validateMailboxConfig(dev, true, false); err != nil {
		t.Fatalf("dev default OFF failed validation: %v", err)
	}

	prod := validMailboxConfigBase(true)
	prod.SESInboundBucket = "invalid/bucket"
	prod.SESInboundPrefix = "../bad"
	prod.SESInboundQueueURL = "not-a-url"
	prod.DNSResolvers = []string{"bad:99999"}
	if err := validateMailboxConfig(prod, true, true); err != nil {
		t.Fatalf("prod OFF should ignore SES own-DNS fields, got: %v", err)
	}
}

func TestMailboxConfigSESOwnDNSResolvedNormalization(t *testing.T) {
	resolved := (MailboxConfig{
		SESOwnDNSEnabled:   true,
		SESRegion:          " US-EAST-1 ",
		SESInboundBucket:   "  zmail-inbound-bucket  ",
		SESInboundPrefix:   "  inbound/raw/ ",
		SESInboundQueueURL: "  https://sqs.us-east-1.amazonaws.com/123456789012/inbound  ",
		DNSResolvers: []string{
			" 1.1.1.1 ",
			"",
			"   ",
			"2001:4860:4860::8888",
			"1.1.1.1:53",
			"dns.google:53",
			"8.8.8.8:5353",
			"[2001:4860:4860::8888]:53",
		},
	}).Resolved(false)

	if resolved.SESRegion != "us-east-1" {
		t.Fatalf("SESRegion = %q; want %q", resolved.SESRegion, "us-east-1")
	}
	if resolved.SESInboundBucket != "zmail-inbound-bucket" {
		t.Fatalf("SESInboundBucket = %q; want %q", resolved.SESInboundBucket, "zmail-inbound-bucket")
	}
	if resolved.SESInboundPrefix != "inbound/raw/" {
		t.Fatalf("SESInboundPrefix = %q; want %q", resolved.SESInboundPrefix, "inbound/raw/")
	}
	if resolved.SESInboundQueueURL != "https://sqs.us-east-1.amazonaws.com/123456789012/inbound" {
		t.Fatalf("SESInboundQueueURL = %q", resolved.SESInboundQueueURL)
	}
	wantResolvers := []string{
		"1.1.1.1:53",
		"[2001:4860:4860::8888]:53",
		"dns.google:53",
		"8.8.8.8:5353",
	}
	if !slices.Equal(resolved.DNSResolvers, wantResolvers) {
		t.Fatalf("DNSResolvers = %v; want %v", resolved.DNSResolvers, wantResolvers)
	}
}

func TestValidateMailboxSESOwnDNSValidConfigurations(t *testing.T) {
	t.Run("minimal valid without cloudflare or custom domains enabled", func(t *testing.T) {
		cfg := validMailboxSESOwnDNSConfig(false)
		cfg.Provider = MailboxProviderLog
		cfg.CustomDomainsEnabled = false
		if err := validateMailboxConfig(cfg, true, false); err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
	})

	t.Run("production valid with prefix and bare IP plus host:port resolvers", func(t *testing.T) {
		cfg := validMailboxSESOwnDNSConfig(true)
		cfg.CustomDomainsEnabled = false
		cfg.SESRegion = " EU-CENTRAL-1 "
		cfg.SESInboundPrefix = "raw/ses/"
		cfg.DNSResolvers = []string{"1.1.1.1", "2001:4860:4860::8888", "dns.quad9.net:53", "9.9.9.9:5353"}
		if err := validateMailboxConfig(cfg, true, true); err != nil {
			t.Fatalf("unexpected error: %v", err)
		}
	})

	t.Run("http queue URL allowed outside production", func(t *testing.T) {
		cfg := validMailboxSESOwnDNSConfig(false)
		cfg.SESInboundQueueURL = "http://localhost:4566/000000000000/zmail-inbound"
		if err := validateMailboxConfig(cfg, true, false); err != nil {
			t.Fatalf("unexpected error for dev http queue URL: %v", err)
		}
	})
}

func TestValidateMailboxSESOwnDNSRejectsInvalidValues(t *testing.T) {
	cases := []struct {
		name       string
		production bool
		mutate     func(*MailboxConfig)
		want       string
	}{
		{
			name:   "missing region",
			mutate: func(c *MailboxConfig) { c.SESRegion = "" },
			want:   "MAILBOX_SES_REGION",
		},
		{
			name:   "china region rejected",
			mutate: func(c *MailboxConfig) { c.SESRegion = "cn-north-1" },
			want:   "MAILBOX_SES_REGION",
		},
		{
			name:   "govcloud region rejected",
			mutate: func(c *MailboxConfig) { c.SESRegion = "us-gov-west-1" },
			want:   "MAILBOX_SES_REGION",
		},
		{
			name:   "malformed region rejected",
			mutate: func(c *MailboxConfig) { c.SESRegion = "us-east" },
			want:   "MAILBOX_SES_REGION",
		},
		{
			name:   "missing inbound bucket",
			mutate: func(c *MailboxConfig) { c.SESInboundBucket = "" },
			want:   "MAILBOX_SES_INBOUND_BUCKET",
		},
		{
			name:   "bucket longer than 63 chars",
			mutate: func(c *MailboxConfig) { c.SESInboundBucket = strings.Repeat("a", 64) },
			want:   "MAILBOX_SES_INBOUND_BUCKET",
		},
		{
			name:   "bucket contains slash",
			mutate: func(c *MailboxConfig) { c.SESInboundBucket = "zmail/inbound" },
			want:   "MAILBOX_SES_INBOUND_BUCKET",
		},
		{
			name:   "bucket contains whitespace",
			mutate: func(c *MailboxConfig) { c.SESInboundBucket = "zmail inbound" },
			want:   "MAILBOX_SES_INBOUND_BUCKET",
		},
		{
			name:   "missing queue URL",
			mutate: func(c *MailboxConfig) { c.SESInboundQueueURL = "" },
			want:   "MAILBOX_SES_INBOUND_QUEUE_URL",
		},
		{
			name:       "http queue URL rejected in production",
			production: true,
			mutate: func(c *MailboxConfig) {
				c.SESInboundQueueURL = "http://sqs.us-east-1.amazonaws.com/123456789012/inbound"
			},
			want: "MAILBOX_SES_INBOUND_QUEUE_URL",
		},
		{
			name: "non-http scheme queue URL",
			mutate: func(c *MailboxConfig) {
				c.SESInboundQueueURL = "ftp://sqs.us-east-1.amazonaws.com/123456789012/inbound"
			},
			want: "MAILBOX_SES_INBOUND_QUEUE_URL",
		},
		{
			name: "queue URL with userinfo",
			mutate: func(c *MailboxConfig) {
				c.SESInboundQueueURL = "https://user:pass@sqs.us-east-1.amazonaws.com/123456789012/inbound"
			},
			want: "MAILBOX_SES_INBOUND_QUEUE_URL",
		},
		{
			name: "queue URL with query",
			mutate: func(c *MailboxConfig) {
				c.SESInboundQueueURL = "https://sqs.us-east-1.amazonaws.com/123456789012/inbound?foo=bar"
			},
			want: "MAILBOX_SES_INBOUND_QUEUE_URL",
		},
		{
			name: "queue URL with fragment",
			mutate: func(c *MailboxConfig) {
				c.SESInboundQueueURL = "https://sqs.us-east-1.amazonaws.com/123456789012/inbound#frag"
			},
			want: "MAILBOX_SES_INBOUND_QUEUE_URL",
		},
		{
			name:   "prefix with whitespace",
			mutate: func(c *MailboxConfig) { c.SESInboundPrefix = "raw inbound/" },
			want:   "MAILBOX_SES_INBOUND_PREFIX",
		},
		{
			name:   "prefix with path traversal",
			mutate: func(c *MailboxConfig) { c.SESInboundPrefix = "raw/../secret" },
			want:   "MAILBOX_SES_INBOUND_PREFIX",
		},
		{
			name:   "resolver hostname missing port",
			mutate: func(c *MailboxConfig) { c.DNSResolvers = []string{"dns.google"} },
			want:   "MAILBOX_DNS_RESOLVERS",
		},
		{
			name:   "resolver empty host",
			mutate: func(c *MailboxConfig) { c.DNSResolvers = []string{":53"} },
			want:   "MAILBOX_DNS_RESOLVERS",
		},
		{
			name:   "resolver port zero",
			mutate: func(c *MailboxConfig) { c.DNSResolvers = []string{"1.1.1.1:0"} },
			want:   "MAILBOX_DNS_RESOLVERS",
		},
		{
			name:   "resolver port out of range",
			mutate: func(c *MailboxConfig) { c.DNSResolvers = []string{"1.1.1.1:65536"} },
			want:   "MAILBOX_DNS_RESOLVERS",
		},
		{
			name:   "resolver non-numeric port",
			mutate: func(c *MailboxConfig) { c.DNSResolvers = []string{"1.1.1.1:dns"} },
			want:   "MAILBOX_DNS_RESOLVERS",
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			cfg := validMailboxSESOwnDNSConfig(tc.production)
			tc.mutate(&cfg)
			err := validateMailboxConfig(cfg, true, tc.production)
			if err == nil || !strings.Contains(err.Error(), tc.want) {
				t.Fatalf("validateMailboxConfig error = %v; want error containing %q", err, tc.want)
			}
		})
	}
}

func TestLoadMailboxSESOwnDNSConfigFromEnv(t *testing.T) {
	t.Setenv("APP_ENV", "development")
	t.Setenv("FASTBUILD_ENV_FILE", "")
	t.Setenv("DB_ENABLED", "false")
	t.Setenv("OPTIONAL_STARTERS", "organization,mailbox")
	t.Setenv("MAILBOX_DOMAIN", "zmail.im")
	t.Setenv("MAILBOX_SES_OWN_DNS_ENABLED", "true")
	t.Setenv("MAILBOX_SES_REGION", " US-WEST-2 ")
	t.Setenv("MAILBOX_SES_INBOUND_BUCKET", "zmail-ses-inbound-dev")
	t.Setenv("MAILBOX_SES_INBOUND_PREFIX", "inbound/raw/")
	t.Setenv("MAILBOX_SES_INBOUND_QUEUE_URL", "https://sqs.us-west-2.amazonaws.com/123456789012/zmail-inbound")
	t.Setenv("MAILBOX_DNS_RESOLVERS", "1.1.1.1, 2001:4860:4860::8888, dns.google:53, 1.1.1.1:53")
	t.Cleanup(func() { LoadFresh() })

	cfg, err := Load()
	if err != nil {
		t.Fatalf("Load: %v", err)
	}
	resolved := cfg.Mailbox.Resolved(false)
	if !resolved.SESOwnDNSEnabled {
		t.Fatal("SESOwnDNSEnabled = false; want true")
	}
	if resolved.SESRegion != "us-west-2" {
		t.Fatalf("SESRegion = %q; want %q", resolved.SESRegion, "us-west-2")
	}
	if resolved.SESInboundBucket != "zmail-ses-inbound-dev" {
		t.Fatalf("SESInboundBucket = %q; want %q", resolved.SESInboundBucket, "zmail-ses-inbound-dev")
	}
	if resolved.SESInboundPrefix != "inbound/raw/" {
		t.Fatalf("SESInboundPrefix = %q; want %q", resolved.SESInboundPrefix, "inbound/raw/")
	}
	if resolved.SESInboundQueueURL != "https://sqs.us-west-2.amazonaws.com/123456789012/zmail-inbound" {
		t.Fatalf("SESInboundQueueURL = %q", resolved.SESInboundQueueURL)
	}
	wantResolvers := []string{"1.1.1.1:53", "[2001:4860:4860::8888]:53", "dns.google:53"}
	if !slices.Equal(resolved.DNSResolvers, wantResolvers) {
		t.Fatalf("DNSResolvers = %v; want %v", resolved.DNSResolvers, wantResolvers)
	}
}
