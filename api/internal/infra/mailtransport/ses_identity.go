package mailtransport

import (
	"context"
	"errors"
)

// ErrSESIdentityNotFound reports that no SES domain identity exists for the requested domain.
var ErrSESIdentityNotFound = errors.New("ses domain identity not found")

// SESDomainIdentity is the narrow projection of an SES domain identity needed for verification
// and MAIL FROM management.
type SESDomainIdentity struct {
	Domain                   string
	DKIMTokens               []string
	DKIMStatus               string
	VerifiedForSendingStatus bool
	MailFromDomain           string
	MailFromDomainStatus     string
}

// SESIdentityClient manages SES domain identities without coupling callers to an SDK.
type SESIdentityClient interface {
	CreateDomainIdentity(ctx context.Context, domainName string) (SESDomainIdentity, error)
	GetDomainIdentity(ctx context.Context, domainName string) (SESDomainIdentity, error)
	SetMailFrom(ctx context.Context, domainName, mailFromDomain string) error
	DeleteDomainIdentity(ctx context.Context, domainName string) error
}

// NewUnconfiguredSESIdentityClient returns an SESIdentityClient whose methods all fail closed
// with ErrNotConfigured.
func NewUnconfiguredSESIdentityClient() SESIdentityClient {
	return unconfiguredSESIdentityClient{}
}

type unconfiguredSESIdentityClient struct{}

func (unconfiguredSESIdentityClient) CreateDomainIdentity(_ context.Context, _ string) (SESDomainIdentity, error) {
	return SESDomainIdentity{}, ErrNotConfigured
}

func (unconfiguredSESIdentityClient) GetDomainIdentity(_ context.Context, _ string) (SESDomainIdentity, error) {
	return SESDomainIdentity{}, ErrNotConfigured
}

func (unconfiguredSESIdentityClient) SetMailFrom(_ context.Context, _, _ string) error {
	return ErrNotConfigured
}

func (unconfiguredSESIdentityClient) DeleteDomainIdentity(_ context.Context, _ string) error {
	return ErrNotConfigured
}
