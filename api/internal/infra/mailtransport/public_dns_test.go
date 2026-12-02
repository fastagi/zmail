package mailtransport

import (
	"context"
	"errors"
	"net"
	"reflect"
	"strings"
	"testing"
	"time"
)

type stubDNSBackend struct {
	lookupTXT   func(ctx context.Context, name string) ([]string, error)
	lookupMX    func(ctx context.Context, name string) ([]*net.MX, error)
	lookupCNAME func(ctx context.Context, name string) (string, error)
	lookupNS    func(ctx context.Context, name string) ([]*net.NS, error)
}

func (s *stubDNSBackend) LookupTXT(ctx context.Context, name string) ([]string, error) {
	if s.lookupTXT == nil {
		return nil, nil
	}
	return s.lookupTXT(ctx, name)
}

func (s *stubDNSBackend) LookupMX(ctx context.Context, name string) ([]*net.MX, error) {
	if s.lookupMX == nil {
		return nil, nil
	}
	return s.lookupMX(ctx, name)
}

func (s *stubDNSBackend) LookupCNAME(ctx context.Context, name string) (string, error) {
	if s.lookupCNAME == nil {
		return "", nil
	}
	return s.lookupCNAME(ctx, name)
}

func (s *stubDNSBackend) LookupNS(ctx context.Context, name string) ([]*net.NS, error) {
	if s.lookupNS == nil {
		return nil, nil
	}
	return s.lookupNS(ctx, name)
}

func TestValidateDNSName(t *testing.T) {
	label63 := strings.Repeat("a", 63)
	label64 := strings.Repeat("a", 64)
	// 63 + 1 + 63 + 1 + 63 + 1 + 61 = 253
	exact253 := label63 + "." + label63 + "." + label63 + "." + strings.Repeat("b", 61)
	if len(exact253) != 253 {
		t.Fatalf("test fixture exact253 has length %d, want 253", len(exact253))
	}
	over253 := exact253 + "c"

	validCases := []struct {
		name string
		in   string
		want string
	}{
		{
			name: "underscore verify label",
			in:   "_zmail-verify.example.com",
			want: "_zmail-verify.example.com",
		},
		{
			name: "dkim selector with trailing dot",
			in:   "tok._domainkey.mail.example.com.cn.",
			want: "tok._domainkey.mail.example.com.cn",
		},
		{
			name: "uppercase and trailing dot normalized",
			in:   "_DMARC.Mail.EXAMPLE.COM.",
			want: "_dmarc.mail.example.com",
		},
		{
			name: "max label length 63",
			in:   label63 + ".example.com",
			want: label63 + ".example.com",
		},
		{
			name: "max total length 253",
			in:   exact253,
			want: exact253,
		},
		{
			name: "max total length 253 with trailing dot",
			in:   exact253 + ".",
			want: exact253,
		},
	}

	for _, tc := range validCases {
		t.Run("valid/"+tc.name, func(t *testing.T) {
			got, err := ValidateDNSName(tc.in)
			if err != nil {
				t.Fatalf("ValidateDNSName(%q) unexpected error: %v", tc.in, err)
			}
			if got != tc.want {
				t.Fatalf("ValidateDNSName(%q) = %q, want %q", tc.in, got, tc.want)
			}
		})
	}

	invalidCases := []struct {
		name string
		in   string
	}{
		{name: "empty", in: ""},
		{name: "single dot", in: "."},
		{name: "double dot only", in: ".."},
		{name: "leading dot", in: ".example.com"},
		{name: "double trailing dot", in: "example.com.."},
		{name: "empty middle label", in: "mail..example.com"},
		{name: "leading space", in: " example.com"},
		{name: "trailing space", in: "example.com "},
		{name: "embedded space", in: "mail example.com"},
		{name: "tab control char", in: "mail\t.example.com"},
		{name: "newline control char", in: "example.com\n"},
		{name: "carriage return control char", in: "example.com\r"},
		{name: "nul control char", in: "mail\x00.example.com"},
		{name: "unit separator control char", in: "mail\x1f.example.com"},
		{name: "del control char", in: "mail\x7f.example.com"},
		{name: "label over 63 chars", in: label64 + ".example.com"},
		{name: "name over 253 chars", in: over253},
		{name: "disallowed punctuation at", in: "user@example.com"},
		{name: "disallowed punctuation slash", in: "example.com/path"},
		{name: "disallowed wildcard", in: "*.example.com"},
		{name: "non-ascii utf8", in: "exämple.com"},
	}

	for _, tc := range invalidCases {
		t.Run("invalid/"+tc.name, func(t *testing.T) {
			got, err := ValidateDNSName(tc.in)
			if !errors.Is(err, ErrInvalidDNSName) {
				t.Fatalf("ValidateDNSName(%q) = (%q, %v), want ErrInvalidDNSName", tc.in, got, err)
			}
			if got != "" {
				t.Fatalf("ValidateDNSName(%q) returned non-empty string %q on error", tc.in, got)
			}
		})
	}
}

func TestLookupRejectsInvalidNameBeforeCallingBackend(t *testing.T) {
	called := false
	backend := &stubDNSBackend{
		lookupTXT: func(context.Context, string) ([]string, error) {
			called = true
			return nil, nil
		},
		lookupMX: func(context.Context, string) ([]*net.MX, error) {
			called = true
			return nil, nil
		},
		lookupCNAME: func(context.Context, string) (string, error) {
			called = true
			return "", nil
		},
		lookupNS: func(context.Context, string) ([]*net.NS, error) {
			called = true
			return nil, nil
		},
	}
	resolver := newPublicDNSResolverWithBackend(backend, time.Second)
	ctx := context.Background()

	if _, err := resolver.LookupTXT(ctx, "bad..example.com"); !errors.Is(err, ErrInvalidDNSName) {
		t.Fatalf("LookupTXT error = %v, want ErrInvalidDNSName", err)
	}
	if _, err := resolver.LookupMX(ctx, "bad example.com"); !errors.Is(err, ErrInvalidDNSName) {
		t.Fatalf("LookupMX error = %v, want ErrInvalidDNSName", err)
	}
	if _, err := resolver.LookupCNAME(ctx, "bad\x00.example.com"); !errors.Is(err, ErrInvalidDNSName) {
		t.Fatalf("LookupCNAME error = %v, want ErrInvalidDNSName", err)
	}
	if _, err := resolver.LookupNS(ctx, ""); !errors.Is(err, ErrInvalidDNSName) {
		t.Fatalf("LookupNS error = %v, want ErrInvalidDNSName", err)
	}
	if called {
		t.Fatal("backend was invoked despite invalid DNS name")
	}
}

func TestLookupTXTCapsRecordCountAndTotalBytes(t *testing.T) {
	t.Run("caps at MaxPublicDNSTXTRecords", func(t *testing.T) {
		records := make([]string, MaxPublicDNSTXTRecords+25)
		for i := range records {
			records[i] = "v=spf1 -all"
		}
		var seenName string
		resolver := newPublicDNSResolverWithBackend(&stubDNSBackend{
			lookupTXT: func(_ context.Context, name string) ([]string, error) {
				seenName = name
				return records, nil
			},
		}, time.Second)

		got, err := resolver.LookupTXT(context.Background(), "_Zmail-Verify.Example.COM.")
		if err != nil {
			t.Fatalf("LookupTXT unexpected error: %v", err)
		}
		if seenName != "_zmail-verify.example.com" {
			t.Fatalf("backend received %q, want %q", seenName, "_zmail-verify.example.com")
		}
		if len(got) != MaxPublicDNSTXTRecords {
			t.Fatalf("len(got) = %d, want %d", len(got), MaxPublicDNSTXTRecords)
		}
	})

	t.Run("caps at MaxPublicDNSTXTBytes", func(t *testing.T) {
		// 10 records of 1000 bytes each = 10,000 bytes > 8,192 bytes; only 8 fit (8,000 bytes).
		chunk := strings.Repeat("x", 1000)
		records := make([]string, 10)
		for i := range records {
			records[i] = chunk
		}
		resolver := newPublicDNSResolverWithBackend(&stubDNSBackend{
			lookupTXT: func(context.Context, string) ([]string, error) {
				return records, nil
			},
		}, time.Second)

		got, err := resolver.LookupTXT(context.Background(), "example.com")
		if err != nil {
			t.Fatalf("LookupTXT unexpected error: %v", err)
		}
		if len(got) != 8 {
			t.Fatalf("len(got) = %d, want 8", len(got))
		}
		totalBytes := 0
		for _, rec := range got {
			totalBytes += len(rec)
		}
		if totalBytes > MaxPublicDNSTXTBytes {
			t.Fatalf("totalBytes = %d, exceeds MaxPublicDNSTXTBytes (%d)", totalBytes, MaxPublicDNSTXTBytes)
		}
		if totalBytes != 8000 {
			t.Fatalf("totalBytes = %d, want 8000", totalBytes)
		}
	})

	t.Run("allows exact MaxPublicDNSTXTBytes boundary", func(t *testing.T) {
		chunk := strings.Repeat("y", 1024)
		records := make([]string, 9) // 9 KiB total; first 8 equal exact 8 KiB
		for i := range records {
			records[i] = chunk
		}
		resolver := newPublicDNSResolverWithBackend(&stubDNSBackend{
			lookupTXT: func(context.Context, string) ([]string, error) {
				return records, nil
			},
		}, time.Second)

		got, err := resolver.LookupTXT(context.Background(), "example.com")
		if err != nil {
			t.Fatalf("LookupTXT unexpected error: %v", err)
		}
		if len(got) != 8 {
			t.Fatalf("len(got) = %d, want 8", len(got))
		}
		totalBytes := 0
		for _, rec := range got {
			totalBytes += len(rec)
		}
		if totalBytes != MaxPublicDNSTXTBytes {
			t.Fatalf("totalBytes = %d, want %d", totalBytes, MaxPublicDNSTXTBytes)
		}
	})
}

func TestLookupMXCNAMENSNormalization(t *testing.T) {
	origMX := []*net.MX{
		{Host: "MX1.Example.COM.", Pref: 10},
		{Host: "mx2.EXAMPLE.net", Pref: 20},
	}
	origNS := []*net.NS{
		{Host: "NS1.CloudFlare.COM."},
		{Host: "ns2.CLOUDFLARE.com"},
	}

	var seenMX, seenCNAME, seenNS string
	resolver := newPublicDNSResolverWithBackend(&stubDNSBackend{
		lookupMX: func(_ context.Context, name string) ([]*net.MX, error) {
			seenMX = name
			return origMX, nil
		},
		lookupCNAME: func(_ context.Context, name string) (string, error) {
			seenCNAME = name
			return "Tok.DKIM.AmazonSES.COM.", nil
		},
		lookupNS: func(_ context.Context, name string) ([]*net.NS, error) {
			seenNS = name
			return origNS, nil
		},
	}, time.Second)

	ctx := context.Background()

	gotMX, err := resolver.LookupMX(ctx, "Mail.Example.COM.")
	if err != nil {
		t.Fatalf("LookupMX unexpected error: %v", err)
	}
	if seenMX != "mail.example.com" {
		t.Fatalf("LookupMX passed %q to backend, want %q", seenMX, "mail.example.com")
	}
	wantMX := []*net.MX{
		{Host: "mx1.example.com", Pref: 10},
		{Host: "mx2.example.net", Pref: 20},
	}
	if !reflect.DeepEqual(gotMX, wantMX) {
		t.Fatalf("LookupMX = %#v, want %#v", gotMX, wantMX)
	}
	if origMX[0].Host != "MX1.Example.COM." {
		t.Fatalf("LookupMX mutated backend MX struct: %q", origMX[0].Host)
	}

	gotCNAME, err := resolver.LookupCNAME(ctx, "Tok._DomainKey.Example.COM.")
	if err != nil {
		t.Fatalf("LookupCNAME unexpected error: %v", err)
	}
	if seenCNAME != "tok._domainkey.example.com" {
		t.Fatalf("LookupCNAME passed %q to backend, want %q", seenCNAME, "tok._domainkey.example.com")
	}
	if gotCNAME != "tok.dkim.amazonses.com" {
		t.Fatalf("LookupCNAME = %q, want %q", gotCNAME, "tok.dkim.amazonses.com")
	}

	gotNS, err := resolver.LookupNS(ctx, "Example.COM.")
	if err != nil {
		t.Fatalf("LookupNS unexpected error: %v", err)
	}
	if seenNS != "example.com" {
		t.Fatalf("LookupNS passed %q to backend, want %q", seenNS, "example.com")
	}
	wantNS := []*net.NS{
		{Host: "ns1.cloudflare.com"},
		{Host: "ns2.cloudflare.com"},
	}
	if !reflect.DeepEqual(gotNS, wantNS) {
		t.Fatalf("LookupNS = %#v, want %#v", gotNS, wantNS)
	}
	if origNS[0].Host != "NS1.CloudFlare.COM." {
		t.Fatalf("LookupNS mutated backend NS struct: %q", origNS[0].Host)
	}
}

func TestLookupPerLookupTimeoutBoundsHungBackend(t *testing.T) {
	hung := func(ctx context.Context) error {
		<-ctx.Done()
		return ctx.Err()
	}
	resolver := newPublicDNSResolverWithBackend(&stubDNSBackend{
		lookupTXT: func(ctx context.Context, _ string) ([]string, error) {
			return nil, hung(ctx)
		},
		lookupMX: func(ctx context.Context, _ string) ([]*net.MX, error) {
			return nil, hung(ctx)
		},
		lookupCNAME: func(ctx context.Context, _ string) (string, error) {
			return "", hung(ctx)
		},
		lookupNS: func(ctx context.Context, _ string) ([]*net.NS, error) {
			return nil, hung(ctx)
		},
	}, 25*time.Millisecond)

	start := time.Now()
	if _, err := resolver.LookupTXT(context.Background(), "example.com"); !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("LookupTXT error = %v, want context.DeadlineExceeded", err)
	}
	if _, err := resolver.LookupMX(context.Background(), "example.com"); !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("LookupMX error = %v, want context.DeadlineExceeded", err)
	}
	if _, err := resolver.LookupCNAME(context.Background(), "example.com"); !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("LookupCNAME error = %v, want context.DeadlineExceeded", err)
	}
	if _, err := resolver.LookupNS(context.Background(), "example.com"); !errors.Is(err, context.DeadlineExceeded) {
		t.Fatalf("LookupNS error = %v, want context.DeadlineExceeded", err)
	}
	if elapsed := time.Since(start); elapsed > 2*time.Second {
		t.Fatalf("four timed-out lookups took %v, expected bounded completion", elapsed)
	}
}

func TestLookupPreservesTighterCallerDeadline(t *testing.T) {
	var seenDeadline time.Time
	resolver := newPublicDNSResolverWithBackend(&stubDNSBackend{
		lookupTXT: func(ctx context.Context, _ string) ([]string, error) {
			var ok bool
			seenDeadline, ok = ctx.Deadline()
			if !ok {
				t.Fatal("expected deadline on lookup context")
			}
			return []string{"ok"}, nil
		},
	}, 5*time.Second)

	callerDeadline := time.Now().Add(150 * time.Millisecond)
	ctx, cancel := context.WithDeadline(context.Background(), callerDeadline)
	defer cancel()

	if _, err := resolver.LookupTXT(ctx, "example.com"); err != nil {
		t.Fatalf("LookupTXT unexpected error: %v", err)
	}
	if !seenDeadline.Equal(callerDeadline) {
		t.Fatalf("lookup deadline = %v, want caller's tighter deadline %v", seenDeadline, callerDeadline)
	}
}

func TestResolverSelectionNormalizationAndFallbackDialer(t *testing.T) {
	t.Run("default resolver and timeout when empty or non-positive", func(t *testing.T) {
		r := NewPublicDNSResolver(nil, 0)
		if r.timeout != DefaultPublicDNSTimeout {
			t.Fatalf("timeout = %v, want %v", r.timeout, DefaultPublicDNSTimeout)
		}
		if r.backend != net.DefaultResolver {
			t.Fatalf("backend = %T, want net.DefaultResolver", r.backend)
		}
	})

	t.Run("normalizes configured resolver addresses", func(t *testing.T) {
		r := NewPublicDNSResolver([]string{
			" 1.1.1.1 ",
			"",
			"8.8.8.8:5353",
			"1.1.1.1:53",
			"2606:4700:4700::1111",
			"[2001:4860:4860::8888]:53",
		}, 2*time.Second)

		want := []string{
			"1.1.1.1:53",
			"8.8.8.8:5353",
			"[2606:4700:4700::1111]:53",
			"[2001:4860:4860::8888]:53",
		}
		if !reflect.DeepEqual(r.resolvers, want) {
			t.Fatalf("resolvers = %#v, want %#v", r.resolvers, want)
		}
		netRes, ok := r.backend.(*net.Resolver)
		if !ok {
			t.Fatalf("backend = %T, want *net.Resolver", r.backend)
		}
		if !netRes.PreferGo || netRes.Dial == nil {
			t.Fatalf("expected PreferGo=true and non-nil Dial on custom *net.Resolver")
		}
	})

	t.Run("fallback dialer tries resolvers in order until one succeeds", func(t *testing.T) {
		addrs := normalizeResolverAddrs([]string{"1.1.1.1", "8.8.8.8:5353", "9.9.9.9"})
		var attempts []string
		errDialFailed := errors.New("dial refused")

		dial := newFallbackDialer(addrs, func(_ context.Context, network, address string) (net.Conn, error) {
			attempts = append(attempts, network+" "+address)
			if address == "1.1.1.1:53" {
				return nil, errDialFailed
			}
			c1, c2 := net.Pipe()
			_ = c2.Close()
			return c1, nil
		})

		conn, err := dial(context.Background(), "udp", "ignored:53")
		if err != nil {
			t.Fatalf("fallback dial unexpected error: %v", err)
		}
		_ = conn.Close()

		wantAttempts := []string{"udp 1.1.1.1:53", "udp 8.8.8.8:5353"}
		if !reflect.DeepEqual(attempts, wantAttempts) {
			t.Fatalf("attempts = %#v, want %#v", attempts, wantAttempts)
		}
	})

	t.Run("fallback dialer returns last error when all resolvers fail", func(t *testing.T) {
		addrs := normalizeResolverAddrs([]string{"1.1.1.1", "8.8.8.8"})
		errFirst := errors.New("first failed")
		errSecond := errors.New("second failed")

		dial := newFallbackDialer(addrs, func(_ context.Context, _, address string) (net.Conn, error) {
			if address == "1.1.1.1:53" {
				return nil, errFirst
			}
			return nil, errSecond
		})

		conn, err := dial(context.Background(), "udp", "ignored:53")
		if conn != nil {
			_ = conn.Close()
			t.Fatal("expected nil conn when all resolvers fail")
		}
		if !errors.Is(err, errSecond) {
			t.Fatalf("error = %v, want %v", err, errSecond)
		}
	})

	t.Run("fallback dialer stops when context is cancelled", func(t *testing.T) {
		addrs := normalizeResolverAddrs([]string{"1.1.1.1", "8.8.8.8"})
		attempts := 0
		ctx, cancel := context.WithCancel(context.Background())
		cancel()

		dial := newFallbackDialer(addrs, func(_ context.Context, _, _ string) (net.Conn, error) {
			attempts++
			return nil, errors.New("should not dial")
		})

		if _, err := dial(ctx, "udp", "ignored:53"); !errors.Is(err, context.Canceled) {
			t.Fatalf("error = %v, want context.Canceled", err)
		}
		if attempts != 0 {
			t.Fatalf("attempts = %d, want 0", attempts)
		}
	})
}

func TestFallbackDialerRotatesAcrossUDPResolvers(t *testing.T) {
	var dialed []string
	dialFn := newFallbackDialer([]string{"1.1.1.1:53", "8.8.8.8:53", "9.9.9.9:53"}, func(_ context.Context, _, addr string) (net.Conn, error) {
		dialed = append(dialed, addr)
		c1, c2 := net.Pipe()
		_ = c2.Close()
		return c1, nil
	})

	for i := 0; i < 3; i++ {
		conn, err := dialFn(context.Background(), "udp", "ignored:53")
		if err != nil {
			t.Fatalf("dial %d: %v", i, err)
		}
		_ = conn.Close()
	}

	want := []string{"1.1.1.1:53", "8.8.8.8:53", "9.9.9.9:53"}
	if len(dialed) != len(want) {
		t.Fatalf("dialed = %v; want %v", dialed, want)
	}
	for i := range want {
		if dialed[i] != want[i] {
			t.Fatalf("dialed = %v; want %v (UDP retries must rotate across resolvers)", dialed, want)
		}
	}
}
