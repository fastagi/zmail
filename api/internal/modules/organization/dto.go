package organization

import (
	"net/mail"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/fastagi/zmail/api/internal/domain"
)

var organizationSlugPattern = regexp.MustCompile("^[a-z0-9](?:[a-z0-9-]{1,48}[a-z0-9])$")

// CreateOrganizationRequest creates one organization and owner membership.
type CreateOrganizationRequest struct {
	Name string `json:"name" binding:"required,min=2,max=100"`
	Slug string `json:"slug" binding:"omitempty,min=3,max=50"`
}

// UpdateOrganizationRequest changes mutable organization settings.
type UpdateOrganizationRequest struct {
	Name string `json:"name" binding:"required,min=2,max=100"`
}

// CreateOrganizationInvitationRequest offers an organization-scoped role to one email address.
type CreateOrganizationInvitationRequest struct {
	Email string                  `json:"email" binding:"required,max=100"`
	Role  domain.OrganizationRole `json:"role" binding:"required"`
	// Developer gives a member developer access on accept, scoped to the organization's default
	// mail domain then. It is ignored for an admin, who has every feature.
	Developer bool `json:"developer"`
}

// AcceptOrganizationInvitationRequest consumes one opaque invitation token.
type AcceptOrganizationInvitationRequest struct {
	Token string `json:"token" binding:"required,max=256"`
}

// UpdateOrganizationMemberRequest changes one non-owner membership role.
type UpdateOrganizationMemberRequest struct {
	Role domain.OrganizationRole `json:"role" binding:"required"`
}

// UpdateOrganizationMemberFeaturesRequest changes the named feature grants of one member; a
// feature left out keeps its value.
type UpdateOrganizationMemberFeaturesRequest struct {
	Broadcasts  *bool `json:"broadcasts"`
	Contacts    *bool `json:"contacts"`
	Templates   *bool `json:"templates"`
	APIKeys     *bool `json:"api_keys"`
	MailClients *bool `json:"mail_clients"`
	Developer   *bool `json:"developer"`
	// DeveloperAllDomains and DeveloperDomains set the developer grant's sending scope: every
	// verified domain of the organization, or the listed ones. A new grant needs one of them.
	DeveloperAllDomains *bool    `json:"developer_all_domains"`
	DeveloperDomains    []string `json:"developer_domains" binding:"omitempty,max=50,dive,required,max=253"`
}

func (r *UpdateOrganizationMemberFeaturesRequest) patch() domain.MemberFeaturePatch {
	if r == nil {
		return domain.MemberFeaturePatch{}
	}
	patch := domain.MemberFeaturePatch{
		Broadcasts: r.Broadcasts, Contacts: r.Contacts, Templates: r.Templates, APIKeys: r.APIKeys,
		MailClients: r.MailClients, Developer: r.Developer,
	}
	if r.DeveloperAllDomains != nil || r.DeveloperDomains != nil {
		grant := domain.DeveloperGrant{Domains: r.DeveloperDomains}
		if r.DeveloperAllDomains != nil {
			grant.AllDomains = *r.DeveloperAllDomains
		}
		patch.DeveloperGrant = &grant
	}
	return patch
}

func (r *UpdateOrganizationMemberFeaturesRequest) validationErrors() map[string][]string {
	if !r.patch().IsEmpty() {
		return nil
	}
	return map[string][]string{
		"features": {"name at least one of broadcasts, contacts, templates, api_keys, mail_clients, or developer"},
	}
}

// MemberFeaturesResponse is what a membership may use. Owners and admins report every feature.
type MemberFeaturesResponse struct {
	Broadcasts  bool `json:"broadcasts"`
	Contacts    bool `json:"contacts"`
	Templates   bool `json:"templates"`
	APIKeys     bool `json:"api_keys"`
	MailClients bool `json:"mail_clients"`
	// Developer includes API keys: api_keys reports true whenever developer does.
	Developer bool `json:"developer"`
}

func toMemberFeaturesResponse(role domain.OrganizationRole, stored domain.MemberFeatures) MemberFeaturesResponse {
	effective := role.EffectiveFeatures(stored)
	return MemberFeaturesResponse{
		Broadcasts:  effective.Broadcasts,
		Contacts:    effective.Contacts,
		Templates:   effective.Templates,
		APIKeys:     effective.Has(domain.MemberFeatureAPIKeys),
		MailClients: effective.MailClients,
		Developer:   effective.Developer,
	}
}

// DeveloperScopeResponse is the sending scope of a member's developer grant.
type DeveloperScopeResponse struct {
	AllDomains bool     `json:"all_domains"`
	Domains    []string `json:"domains"`
}

// toDeveloperScopeResponse is nil for owners and admins, who are unrestricted, and for a member
// without the grant.
func toDeveloperScopeResponse(role domain.OrganizationRole, grant *domain.DeveloperGrant) *DeveloperScopeResponse {
	if role.CanManageOrganization() || grant == nil {
		return nil
	}
	domains := append([]string{}, grant.Domains...)
	return &DeveloperScopeResponse{AllDomains: grant.AllDomains, Domains: domains}
}

// TransferOrganizationOwnershipRequest selects an existing member as the new owner.
type TransferOrganizationOwnershipRequest struct {
	NewOwnerMemberID uint `json:"new_owner_member_id" binding:"required"`
}

// OrganizationResponse is a membership-scoped organization view.
type OrganizationResponse struct {
	ID   uint   `json:"id"`
	Name string `json:"name"`
	Slug string `json:"slug"`
	// Kind is team or personal.
	Kind     domain.OrganizationKind `json:"kind"`
	Role     domain.OrganizationRole `json:"role"`
	Features MemberFeaturesResponse  `json:"features"`
	// DeveloperScope is null unless the member holds a developer grant.
	DeveloperScope *DeveloperScopeResponse `json:"developer_scope"`
	CreatedAt      time.Time               `json:"created_at"`
	UpdatedAt      time.Time               `json:"updated_at"`
}

// OrganizationContextResponse is the verified request-scoped tenant identity.
type OrganizationContextResponse struct {
	OrganizationID   uint                    `json:"organization_id"`
	OrganizationName string                  `json:"organization_name"`
	OrganizationSlug string                  `json:"organization_slug"`
	MembershipID     uint                    `json:"membership_id"`
	UserID           uint                    `json:"user_id"`
	Role             domain.OrganizationRole `json:"role"`
	Features         MemberFeaturesResponse  `json:"features"`
	DeveloperScope   *DeveloperScopeResponse `json:"developer_scope"`
}

// OrganizationMemberResponse is the PII-minimized public member view.
type OrganizationMemberResponse struct {
	ID             uint                    `json:"id"`
	UserID         uint                    `json:"user_id"`
	Username       string                  `json:"username"`
	Nickname       string                  `json:"nickname,omitempty"`
	Avatar         string                  `json:"avatar,omitempty"`
	Role           domain.OrganizationRole `json:"role"`
	Features       MemberFeaturesResponse  `json:"features"`
	DeveloperScope *DeveloperScopeResponse `json:"developer_scope"`
	JoinedAt       time.Time               `json:"joined_at"`
	UpdatedAt      time.Time               `json:"updated_at"`
}

// OrganizationOwnershipTransferResponse exposes both post-transfer roles.
type OrganizationOwnershipTransferResponse struct {
	PreviousOwner *OrganizationMemberResponse `json:"previous_owner"`
	NewOwner      *OrganizationMemberResponse `json:"new_owner"`
}

// InvitationEmailSendStatus describes only the synchronous provider request.
type InvitationEmailSendStatus string

const (
	InvitationEmailSendStatusAcceptedByProvider InvitationEmailSendStatus = "accepted_by_provider"
	InvitationEmailSendStatusFailed             InvitationEmailSendStatus = "failed"
	InvitationEmailSendStatusNotConfigured      InvitationEmailSendStatus = "not_configured"
)

// OrganizationInvitationResponse is a token-free invitation history view.
type OrganizationInvitationResponse struct {
	ID             uint                                `json:"id"`
	OrganizationID uint                                `json:"organization_id"`
	Email          string                              `json:"email"`
	Role           domain.OrganizationRole             `json:"role"`
	Status         domain.OrganizationInvitationStatus `json:"status"`
	ExpiresAt      time.Time                           `json:"expires_at"`
	// EmailSendStatus and EmailAttemptedAt describe the latest email attempt; null when unknown.
	EmailSendStatus  *InvitationEmailSendStatus `json:"email_send_status"`
	EmailAttemptedAt *time.Time                 `json:"email_attempted_at"`
	CreatedAt        time.Time                  `json:"created_at"`
	UpdatedAt        time.Time                  `json:"updated_at"`
}

// CreateOrganizationInvitationResponse keeps resource state separate from the email attempt.
type CreateOrganizationInvitationResponse struct {
	Invitation      *OrganizationInvitationResponse `json:"invitation"`
	EmailSendStatus InvitationEmailSendStatus       `json:"email_send_status"`
	// InvitationURL is shown once, to the manager whose call minted its token; omitted otherwise.
	InvitationURL string `json:"invitation_url,omitempty"`
}

// OrganizationInvitationResult is the service result before transport mapping.
type OrganizationInvitationResult struct {
	Invitation      *domain.OrganizationInvitation
	EmailSendStatus InvitationEmailSendStatus
	// InvitationURL is the accept link for a token minted by this call; empty when no token was
	// minted or no console origin is configured. It is a bearer secret: never log or store it.
	InvitationURL string
}

func (r *CreateOrganizationRequest) validationErrors() map[string][]string {
	errors := make(map[string][]string)
	if r == nil || !validOrganizationName(r.Name) {
		errors["name"] = []string{"name must contain between 2 and 100 characters"}
	}
	if r != nil && r.Slug != "" && !validOrganizationSlug(r.Slug) {
		errors["slug"] = []string{"slug must contain 3-50 lowercase letters, numbers, or hyphens and cannot end with a hyphen"}
	}
	return errors
}

func (r *UpdateOrganizationRequest) validationErrors() map[string][]string {
	if r != nil && validOrganizationName(r.Name) {
		return nil
	}
	return map[string][]string{
		"name": {"name must contain between 2 and 100 characters"},
	}
}

func (r *CreateOrganizationInvitationRequest) validationErrors() map[string][]string {
	errors := make(map[string][]string)
	if r == nil || !validInvitationEmailInput(r.Email) {
		errors["email"] = []string{"email must be a valid address with at most 100 characters"}
	}
	if r == nil || !r.Role.CanBeInvited() {
		errors["role"] = []string{"role must be admin or member"}
	}
	return errors
}

func (r *AcceptOrganizationInvitationRequest) validationErrors() map[string][]string {
	if r != nil && strings.TrimSpace(r.Token) != "" {
		return nil
	}
	return map[string][]string{
		"token": {"token is required"},
	}
}

func (r *UpdateOrganizationMemberRequest) validationErrors() map[string][]string {
	if r != nil && r.Role.CanBeInvited() {
		return nil
	}
	return map[string][]string{
		"role": {"role must be admin or member"},
	}
}

func (r *TransferOrganizationOwnershipRequest) validationErrors() map[string][]string {
	if r != nil && r.NewOwnerMemberID > 0 {
		return nil
	}
	return map[string][]string{
		"new_owner_member_id": {"new_owner_member_id must be a positive integer"},
	}
}

func validOrganizationName(name string) bool {
	length := utf8.RuneCountInString(strings.TrimSpace(name))
	return length >= 2 && length <= 100
}

func validOrganizationSlug(slug string) bool {
	return organizationSlugPattern.MatchString(slug)
}

func normalizeInvitationEmail(value string) string {
	return strings.ToLower(strings.TrimSpace(value))
}

func validInvitationEmailInput(value string) bool {
	normalized := normalizeInvitationEmail(value)
	if normalized == "" || len(normalized) > 100 {
		return false
	}
	address, err := mail.ParseAddress(normalized)
	return err == nil && address.Address == normalized
}

func toResponse(membership *domain.OrganizationMembership) *OrganizationResponse {
	if membership == nil || membership.Organization == nil {
		return nil
	}
	organization := membership.Organization
	return &OrganizationResponse{
		ID:             organization.ID,
		Name:           organization.Name,
		Slug:           organization.Slug,
		Kind:           organizationKind(organization.Kind),
		Role:           membership.Role,
		Features:       toMemberFeaturesResponse(membership.Role, membership.Features),
		DeveloperScope: toDeveloperScopeResponse(membership.Role, membership.DeveloperGrant),
		CreatedAt:      organization.CreatedAt,
		UpdatedAt:      organization.UpdatedAt,
	}
}

func organizationKind(kind domain.OrganizationKind) domain.OrganizationKind {
	if kind == "" {
		return domain.OrganizationKindTeam
	}
	return kind
}

func toContextResponse(resolved domain.OrganizationContext) *OrganizationContextResponse {
	return &OrganizationContextResponse{
		OrganizationID:   resolved.OrganizationID,
		OrganizationName: resolved.OrganizationName,
		OrganizationSlug: resolved.OrganizationSlug,
		MembershipID:     resolved.MembershipID,
		UserID:           resolved.UserID,
		Role:             resolved.Role,
		Features:         toMemberFeaturesResponse(resolved.Role, resolved.Features),
		DeveloperScope:   toDeveloperScopeResponse(resolved.Role, resolved.DeveloperGrant),
	}
}

func toMemberResponse(membership *domain.OrganizationMembership) *OrganizationMemberResponse {
	if membership == nil {
		return nil
	}
	response := &OrganizationMemberResponse{
		ID:             membership.ID,
		UserID:         membership.UserID,
		Role:           membership.Role,
		Features:       toMemberFeaturesResponse(membership.Role, membership.Features),
		DeveloperScope: toDeveloperScopeResponse(membership.Role, membership.DeveloperGrant),
		JoinedAt:       membership.CreatedAt,
		UpdatedAt:      membership.UpdatedAt,
	}
	if membership.User != nil {
		response.Username = membership.User.Username
		response.Nickname = membership.User.Nickname
		response.Avatar = membership.User.Avatar
	}
	return response
}

func toInvitationResponse(invitation *domain.OrganizationInvitation, now time.Time) *OrganizationInvitationResponse {
	if invitation == nil {
		return nil
	}
	return &OrganizationInvitationResponse{
		ID:               invitation.ID,
		OrganizationID:   invitation.OrganizationID,
		Email:            invitation.Email,
		Role:             invitation.Role,
		Status:           invitation.Status(now),
		ExpiresAt:        invitation.ExpiresAt,
		EmailSendStatus:  invitationEmailSendStatus(invitation.EmailSendStatus),
		EmailAttemptedAt: invitation.EmailAttemptedAt,
		CreatedAt:        invitation.CreatedAt,
		UpdatedAt:        invitation.UpdatedAt,
	}
}

func toCreateInvitationResponse(result *OrganizationInvitationResult) *CreateOrganizationInvitationResponse {
	return &CreateOrganizationInvitationResponse{
		Invitation:      toInvitationResponse(result.Invitation, time.Now().UTC()),
		EmailSendStatus: result.EmailSendStatus,
		InvitationURL:   result.InvitationURL,
	}
}

func invitationEmailSendStatus(value string) *InvitationEmailSendStatus {
	if value == "" {
		return nil
	}
	status := InvitationEmailSendStatus(value)
	return &status
}
