package domain

import (
	"errors"
	"time"
)

// Domain-specific errors
// These are business errors that can be returned by any layer
var (
	// User errors
	ErrUserNotFound              = errors.New("user not found")
	ErrEmailAlreadyExists        = errors.New("email already registered")
	ErrUsernameAlreadyExists     = errors.New("username already registered")
	ErrInvalidCredentials        = errors.New("invalid username or password")
	ErrAccountDisabled           = errors.New("account is disabled")
	ErrRegistrationDisabled      = errors.New("registration is disabled")
	ErrAuthenticationRequired    = errors.New("authentication is required")
	ErrPasswordResetTokenInvalid = errors.New("password reset token is invalid")
	ErrPasswordResetTokenExpired = errors.New("password reset token is expired")
	ErrSignInThrottled           = errors.New("too many failed sign-in attempts")
	ErrTOTPRequired              = errors.New("an authenticator code is required")
	ErrTOTPInvalid               = errors.New("the authenticator code is wrong or already used")
	ErrTOTPAlreadyEnabled        = errors.New("two-factor sign-in is already on")
	ErrTOTPNotEnabled            = errors.New("two-factor sign-in is off")

	// ErrRegistrationEmailCodeRequired means registration needs an email code and none was sent.
	ErrRegistrationEmailCodeRequired = errors.New("registration email code is required")
	// ErrRegistrationEmailCodeInvalid covers a wrong, used, superseded, or never-issued code.
	ErrRegistrationEmailCodeInvalid = errors.New("registration email code is invalid")
	// ErrRegistrationEmailCodeExpired covers an expired code and one whose attempts are spent.
	ErrRegistrationEmailCodeExpired = errors.New("registration email code is expired")

	// ErrGoogleNotConfigured means GOOGLE_OAUTH_CLIENT_ID and GOOGLE_OAUTH_CLIENT_SECRET are unset.
	ErrGoogleNotConfigured = errors.New("google sign-in is not configured")
	// ErrGoogleStateInvalid covers an unknown, used, or expired sign-in state and a nonce mismatch.
	ErrGoogleStateInvalid = errors.New("google sign-in state is invalid")
	// ErrGoogleEmailUnverified means Google did not vouch for the account's email address.
	ErrGoogleEmailUnverified = errors.New("google account email is not verified")
	// ErrGoogleRegistrationClosed means the Google account has no Zmail account and sign-up is closed.
	ErrGoogleRegistrationClosed = errors.New("google sign-in cannot create an account while registration is closed")
	// ErrGoogleSignInFailed means Google refused the code or answered with an unusable ID token.
	ErrGoogleSignInFailed = errors.New("google sign-in failed")

	// Permission errors
	ErrPermissionDenied            = errors.New("permission denied")
	ErrPermissionUnknown           = errors.New("permission is not registered")
	ErrAccessRoleNotFound          = errors.New("access role not found")
	ErrAccessRoleSlugAlreadyExists = errors.New("access role slug already exists")

	// API key errors
	ErrAPIKeyNotFound = errors.New("api key not found")
	ErrAPIKeyInvalid  = errors.New("api key is invalid")
	ErrAPIKeyExpired  = errors.New("api key is expired")
	ErrAPIKeyRevoked  = errors.New("api key is revoked")
	// ErrAPIKeyOrganizationMismatch: an organization-bound key named another organization.
	ErrAPIKeyOrganizationMismatch = errors.New("api key is bound to another organization")
	// ErrAPIKeyDomainNotAllowed: a domain-restricted key tried to send from another domain.
	ErrAPIKeyDomainNotAllowed = errors.New("api key may not send from this domain")
	// ErrDeveloperDomainNotAllowed: a developer acted on a sending domain outside the grant's scope.
	ErrDeveloperDomainNotAllowed = errors.New("sending domain is outside the developer grant")

	// Organization errors
	ErrOrganizationNotFound                       = errors.New("organization not found")
	ErrOrganizationContextRequired                = errors.New("organization context is required")
	ErrOrganizationContextInvalid                 = errors.New("organization context is invalid")
	ErrOrganizationSlugAlreadyExists              = errors.New("organization slug already exists")
	ErrOrganizationOwnershipTransferRequired      = errors.New("organization ownership must be transferred first")
	ErrOrganizationOwnershipTransferTargetInvalid = errors.New("organization ownership transfer target is invalid")
	ErrOrganizationMembershipExitRequired         = errors.New("organization memberships must be exited before account deletion")
	ErrOrganizationPersonal                       = errors.New("a personal space cannot have other members")
	ErrOrganizationSuspended                      = errors.New("organization suspended by the platform operator")
	ErrOrganizationMemberNotFound                 = errors.New("organization member not found")
	ErrOrganizationInvitationNotFound             = errors.New("organization invitation not found")
	ErrOrganizationInvitationInvalid              = errors.New("organization invitation is invalid")
	ErrOrganizationInvitationExpired              = errors.New("organization invitation is expired")
	ErrOrganizationInvitationEmailMismatch        = errors.New("organization invitation belongs to another account")
	ErrOrganizationInvitationAlreadyPending       = errors.New("organization invitation is already pending")
	ErrOrganizationMemberAlreadyExists            = errors.New("organization member already exists")
	ErrOrganizationFeatureNotGranted              = errors.New("organization feature is not granted to this member")
	ErrOrganizationMemberFeaturesFixed            = errors.New("owners and admins always have every feature")

	// Notification errors
	ErrNotificationNotFound            = errors.New("notification not found")
	ErrNotificationIdempotencyConflict = errors.New("notification idempotency key conflicts with existing content")
	ErrNotificationInvalidChannel      = errors.New("notification channel is invalid")

	// Asset errors
	ErrAssetNotFound            = errors.New("asset not found")
	ErrAssetNotReady            = errors.New("asset is not ready")
	ErrAssetIdempotencyConflict = errors.New("asset idempotency key conflicts with existing metadata")
	ErrAssetCleanupRequired     = errors.New("active assets must be deleted before account deletion")
	ErrAssetUploadExpired       = errors.New("asset upload expired")
	ErrAssetSizeExceeded        = errors.New("asset size exceeds policy")
	ErrAssetInvalidMediaType    = errors.New("asset media type is invalid")

	// Setting errors
	ErrSettingNotFound             = errors.New("setting not found")
	ErrSettingInvalidValue         = errors.New("setting value is invalid")
	ErrSettingVersionConflict      = errors.New("setting version conflict")
	ErrSettingPreconditionRequired = errors.New("setting version precondition is required")

	// Usage errors
	ErrUsageMetricNotFound       = errors.New("usage metric not found")
	ErrUsageInvalidEvent         = errors.New("usage event is invalid")
	ErrUsageEventOutsideWindow   = errors.New("usage event is outside the accepted time window")
	ErrUsageIdempotencyConflict  = errors.New("usage event idempotency conflict")
	ErrUsageQuotaExceeded        = errors.New("usage quota exceeded")
	ErrUsageQuotaVersionConflict = errors.New("usage quota version conflict")
	ErrUsagePreconditionRequired = errors.New("usage quota version precondition is required")

	// Webhook errors
	ErrWebhookEndpointNotFound        = errors.New("webhook endpoint not found")
	ErrWebhookDeliveryNotFound        = errors.New("webhook delivery not found")
	ErrWebhookInvalidEventType        = errors.New("webhook event type is invalid")
	ErrWebhookInvalidTarget           = errors.New("webhook target is invalid")
	ErrWebhookIdempotencyConflict     = errors.New("webhook event idempotency conflict")
	ErrWebhookEndpointVersionConflict = errors.New("webhook endpoint version conflict")
	ErrWebhookPreconditionRequired    = errors.New("webhook endpoint version precondition is required")
	ErrWebhookReplayNotAllowed        = errors.New("webhook delivery replay is not allowed")

	// Generic errors
	ErrNotFound           = errors.New("resource not found")
	ErrConflict           = errors.New("resource already exists")
	ErrInvalidInput       = errors.New("invalid input")
	ErrServiceUnavailable = errors.New("required service unavailable")

	ErrOperatorForbidden       = errors.New("caller is not a platform operator")
	ErrOperatorCapability      = errors.New("operator grant does not include this capability")
	ErrOperatorTargetProtected = errors.New("target account holds an operator grant")
	// ErrOperatorContentNotEligible: the message exists in the organization but is not an outbound
	// organization broadcast, so no operator may read its body.
	ErrOperatorContentNotEligible = errors.New("message body is not readable by operators")
)

// Events
const (
	EventUserCreated = "user.created"
)

// UserCreatedEvent is triggered when a new user registers
type UserCreatedEvent struct {
	User       *User
	occurredAt time.Time
}

func NewUserCreatedEvent(user *User) UserCreatedEvent {
	return UserCreatedEvent{
		User:       user,
		occurredAt: time.Now(),
	}
}

func (e UserCreatedEvent) EventName() string {
	return EventUserCreated
}

func (e UserCreatedEvent) OccurredAt() time.Time {
	return e.occurredAt
}

func (e UserCreatedEvent) Data() any {
	return e.User
}
