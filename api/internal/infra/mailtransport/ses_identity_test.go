package mailtransport

import (
	"context"
	"errors"
	"testing"
)

func TestUnconfiguredSESIdentityClient(t *testing.T) {
	client := NewUnconfiguredSESIdentityClient()
	ctx := context.Background()

	if _, err := client.CreateDomainIdentity(ctx, "example.com"); !errors.Is(err, ErrNotConfigured) {
		t.Fatalf("CreateDomainIdentity error = %v, want ErrNotConfigured", err)
	}
	if _, err := client.GetDomainIdentity(ctx, "example.com"); !errors.Is(err, ErrNotConfigured) {
		t.Fatalf("GetDomainIdentity error = %v, want ErrNotConfigured", err)
	}
	if err := client.SetMailFrom(ctx, "example.com", "mail.example.com"); !errors.Is(err, ErrNotConfigured) {
		t.Fatalf("SetMailFrom error = %v, want ErrNotConfigured", err)
	}
	if err := client.DeleteDomainIdentity(ctx, "example.com"); !errors.Is(err, ErrNotConfigured) {
		t.Fatalf("DeleteDomainIdentity error = %v, want ErrNotConfigured", err)
	}
}
