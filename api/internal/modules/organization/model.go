package organization

import (
	"time"

	"github.com/fastagi/zmail/api/internal/domain"
	"github.com/fastagi/zmail/api/internal/modules/user"
)

// OrganizationPO is the organization persistence model.
type OrganizationPO struct {
	ID        uint   `gorm:"primaryKey"`
	Name      string `gorm:"size:100;not null"`
	Slug      string `gorm:"size:50;not null;uniqueIndex"`
	CreatedBy uint   `gorm:"not null;index;uniqueIndex:idx_organizations_personal_owner,where:kind = 'personal'"`
	// Kind is team, or personal for the one space an account keeps to itself.
	Kind string `gorm:"size:16;not null;default:'team';check:chk_organizations_kind,kind IN ('team', 'personal')"`
	// SuspendedAt is set while a platform operator has suspended the organization.
	SuspendedAt      *time.Time
	SuspensionReason string `gorm:"size:500;not null;default:''"`
	// DailySendLimit, when set by a platform operator, replaces the instance limit of every lane.
	DailySendLimit *int
	// OutboundProviderPolicy selects which outbound provider(s) deliver the organization's mail.
	OutboundProviderPolicy string `gorm:"size:32;not null;default:'cloudflare'"`
	CreatedAt              time.Time
	UpdatedAt              time.Time
	Creator                user.UserPO `gorm:"foreignKey:CreatedBy;references:ID;constraint:OnUpdate:CASCADE,OnDelete:RESTRICT"`
}

// TableName returns the stable organization table name.
func (OrganizationPO) TableName() string {
	return "organizations"
}

// OrganizationMembershipPO is the organization membership persistence model.
type OrganizationMembershipPO struct {
	ID             uint   `gorm:"primaryKey"`
	OrganizationID uint   `gorm:"not null;uniqueIndex:idx_organization_memberships_org_user,priority:1"`
	UserID         uint   `gorm:"not null;uniqueIndex:idx_organization_memberships_org_user,priority:2;index:idx_organization_memberships_user_created,priority:1;index:idx_organization_memberships_user_role,priority:1"`
	Role           string `gorm:"size:16;not null;index:idx_organization_memberships_user_role,priority:2;check:organization_memberships_role_check,role IN ('owner','admin','member')"`
	// Feature grants matter only for the member role. The column defaults are the grants a new
	// member starts with; updates always write explicit values.
	CanUseBroadcasts  bool      `gorm:"not null;default:false"`
	CanUseContacts    bool      `gorm:"not null;default:true"`
	CanUseTemplates   bool      `gorm:"not null;default:true"`
	CanUseAPIKeys     bool      `gorm:"column:can_use_api_keys;not null;default:false"`
	CanUseMailClients bool      `gorm:"not null;default:true"`
	CreatedAt         time.Time `gorm:"index:idx_organization_memberships_user_created,priority:2"`
	UpdatedAt         time.Time
	Organization      OrganizationPO `gorm:"foreignKey:OrganizationID;references:ID;constraint:OnUpdate:CASCADE,OnDelete:CASCADE"`
	User              user.UserPO    `gorm:"foreignKey:UserID;references:ID;constraint:OnUpdate:CASCADE,OnDelete:RESTRICT"`
	// DeveloperGrant is loaded only where a query preloads it; nil means no grant.
	DeveloperGrant *MemberDeveloperGrantPO `gorm:"foreignKey:MembershipID;references:ID;constraint:OnUpdate:CASCADE,OnDelete:CASCADE"`
}

func (po *OrganizationMembershipPO) features() domain.MemberFeatures {
	return domain.MemberFeatures{
		Broadcasts:  po.CanUseBroadcasts,
		Contacts:    po.CanUseContacts,
		Templates:   po.CanUseTemplates,
		APIKeys:     po.CanUseAPIKeys,
		MailClients: po.CanUseMailClients,
		Developer:   po.DeveloperGrant != nil,
	}
}

// memberFeatureColumns maps features onto their columns for an explicit update.
func memberFeatureColumns(features domain.MemberFeatures) map[string]any {
	return map[string]any{
		"can_use_broadcasts":   features.Broadcasts,
		"can_use_contacts":     features.Contacts,
		"can_use_templates":    features.Templates,
		"can_use_api_keys":     features.APIKeys,
		"can_use_mail_clients": features.MailClients,
	}
}

// TableName returns the stable organization membership table name.
func (OrganizationMembershipPO) TableName() string {
	return "organization_memberships"
}

// OrganizationInvitationPO is the invitation persistence model. PendingKey is
// nullable so every database driver can enforce one active invite while still
// retaining accepted and revoked history.
type OrganizationInvitationPO struct {
	ID             uint       `gorm:"primaryKey"`
	OrganizationID uint       `gorm:"not null;index:idx_organization_invitations_org_created,priority:1;index:idx_organization_invitations_org_email,priority:1"`
	InvitedBy      uint       `gorm:"not null;index"`
	Email          string     `gorm:"size:100;not null;index:idx_organization_invitations_org_email,priority:2"`
	Role           string     `gorm:"size:16;not null;check:organization_invitations_role_check,role IN ('admin','member')"`
	TokenHash      string     `gorm:"size:64;not null;uniqueIndex"`
	PendingKey     *string    `gorm:"size:64;uniqueIndex"`
	ExpiresAt      time.Time  `gorm:"not null;index"`
	AcceptedAt     *time.Time `gorm:"index"`
	AcceptedBy     *uint      `gorm:"index"`
	RevokedAt      *time.Time `gorm:"index"`
	RevokedBy      *uint      `gorm:"index"`
	CreatedAt      time.Time  `gorm:"index:idx_organization_invitations_org_created,priority:2"`
	UpdatedAt      time.Time
	Organization   OrganizationPO `gorm:"foreignKey:OrganizationID;references:ID;constraint:OnUpdate:CASCADE,OnDelete:CASCADE"`
	Inviter        user.UserPO    `gorm:"foreignKey:InvitedBy;references:ID;constraint:OnUpdate:CASCADE,OnDelete:RESTRICT"`
	Acceptor       *user.UserPO   `gorm:"foreignKey:AcceptedBy;references:ID;constraint:OnUpdate:CASCADE,OnDelete:RESTRICT"`
	Revoker        *user.UserPO   `gorm:"foreignKey:RevokedBy;references:ID;constraint:OnUpdate:CASCADE,OnDelete:RESTRICT"`

	// Latest invitation email attempt; NULL when unknown.
	EmailSendStatus  *string `gorm:"size:32"`
	EmailAttemptedAt *time.Time

	// Grants the membership starts with when the invitation is accepted.
	CanUseBroadcasts  bool `gorm:"not null;default:false"`
	CanUseContacts    bool `gorm:"not null;default:true"`
	CanUseTemplates   bool `gorm:"not null;default:true"`
	CanUseAPIKeys     bool `gorm:"column:can_use_api_keys;not null;default:false"`
	CanUseMailClients bool `gorm:"not null;default:true"`
	// GrantDeveloper gives the member developer access on accept, scoped to the organization's
	// default mail domain then. It lives in organization_invitation_developer_grants.
	GrantDeveloper bool `gorm:"-"`
}

// InvitationDeveloperGrantPO marks an invitation that gives developer access on accept.
type InvitationDeveloperGrantPO struct {
	InvitationID uint `gorm:"primaryKey;autoIncrement:false"`
	CreatedAt    time.Time

	Invitation *OrganizationInvitationPO `gorm:"foreignKey:InvitationID;references:ID;constraint:OnDelete:CASCADE"`
}

// TableName returns the invitation developer grant table name.
func (InvitationDeveloperGrantPO) TableName() string {
	return "organization_invitation_developer_grants"
}

// TableName returns the stable organization invitation table name.
func (OrganizationInvitationPO) TableName() string {
	return "organization_invitations"
}

func newOrganizationPO(organization *domain.Organization) *OrganizationPO {
	if organization == nil {
		return nil
	}
	return &OrganizationPO{
		ID:        organization.ID,
		Name:      organization.Name,
		Slug:      organization.Slug,
		Kind:      string(organization.Kind),
		CreatedBy: organization.CreatedBy,
		CreatedAt: organization.CreatedAt,
		UpdatedAt: organization.UpdatedAt,
	}
}

func newMembershipPO(membership *domain.OrganizationMembership) *OrganizationMembershipPO {
	if membership == nil {
		return nil
	}
	return &OrganizationMembershipPO{
		ID:             membership.ID,
		OrganizationID: membership.OrganizationID,
		UserID:         membership.UserID,
		Role:           string(membership.Role),
		CreatedAt:      membership.CreatedAt,
		UpdatedAt:      membership.UpdatedAt,
	}
}

func newInvitationPO(invitation *domain.OrganizationInvitation) *OrganizationInvitationPO {
	if invitation == nil {
		return nil
	}
	return &OrganizationInvitationPO{
		ID:                invitation.ID,
		OrganizationID:    invitation.OrganizationID,
		InvitedBy:         invitation.InvitedBy,
		Email:             invitation.Email,
		Role:              string(invitation.Role),
		TokenHash:         invitation.TokenHash,
		ExpiresAt:         invitation.ExpiresAt,
		AcceptedAt:        invitation.AcceptedAt,
		AcceptedBy:        invitation.AcceptedBy,
		RevokedAt:         invitation.RevokedAt,
		RevokedBy:         invitation.RevokedBy,
		EmailSendStatus:   optionalString(invitation.EmailSendStatus),
		EmailAttemptedAt:  invitation.EmailAttemptedAt,
		CanUseBroadcasts:  invitation.Features.Broadcasts,
		CanUseContacts:    invitation.Features.Contacts,
		CanUseTemplates:   invitation.Features.Templates,
		CanUseAPIKeys:     invitation.Features.APIKeys,
		CanUseMailClients: invitation.Features.MailClients,
		GrantDeveloper:    invitation.Features.Developer,
		CreatedAt:         invitation.CreatedAt,
		UpdatedAt:         invitation.UpdatedAt,
	}
}

func optionalString(value string) *string {
	if value == "" {
		return nil
	}
	return &value
}

func (po *OrganizationPO) toDomain() *domain.Organization {
	if po == nil {
		return nil
	}
	return &domain.Organization{
		ID:        po.ID,
		Name:      po.Name,
		Slug:      po.Slug,
		Kind:      domain.OrganizationKind(po.Kind),
		CreatedBy: po.CreatedBy,
		CreatedAt: po.CreatedAt,
		UpdatedAt: po.UpdatedAt,
	}
}

func (po *OrganizationMembershipPO) toDomain() *domain.OrganizationMembership {
	if po == nil {
		return nil
	}
	membership := &domain.OrganizationMembership{
		ID:             po.ID,
		OrganizationID: po.OrganizationID,
		UserID:         po.UserID,
		Role:           domain.OrganizationRole(po.Role),
		Features:       po.features(),
		DeveloperGrant: po.DeveloperGrant.toDomain(),
		Organization:   po.Organization.toDomain(),
		CreatedAt:      po.CreatedAt,
		UpdatedAt:      po.UpdatedAt,
	}
	if po.User.ID != 0 {
		membership.User = &domain.User{
			ID:       po.User.ID,
			Username: po.User.Username,
			Nickname: po.User.Nickname,
			Avatar:   po.User.Avatar,
		}
	}
	return membership
}

func (po *OrganizationInvitationPO) toDomain() *domain.OrganizationInvitation {
	if po == nil {
		return nil
	}
	return &domain.OrganizationInvitation{
		ID:               po.ID,
		OrganizationID:   po.OrganizationID,
		InvitedBy:        po.InvitedBy,
		Email:            po.Email,
		Role:             domain.OrganizationRole(po.Role),
		TokenHash:        po.TokenHash,
		ExpiresAt:        po.ExpiresAt,
		AcceptedAt:       po.AcceptedAt,
		AcceptedBy:       po.AcceptedBy,
		RevokedAt:        po.RevokedAt,
		RevokedBy:        po.RevokedBy,
		EmailSendStatus:  derefString(po.EmailSendStatus),
		EmailAttemptedAt: po.EmailAttemptedAt,
		Features: domain.MemberFeatures{
			Broadcasts:  po.CanUseBroadcasts,
			Contacts:    po.CanUseContacts,
			Templates:   po.CanUseTemplates,
			APIKeys:     po.CanUseAPIKeys,
			MailClients: po.CanUseMailClients,
			Developer:   po.GrantDeveloper,
		},
		CreatedAt: po.CreatedAt,
		UpdatedAt: po.UpdatedAt,
	}
}

func derefString(value *string) string {
	if value == nil {
		return ""
	}
	return *value
}
