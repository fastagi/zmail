import 'server-only';

import type { AuthUser } from '@/features/auth/types';
import type {
  AcceptOrganizationInvitationInput,
  CreateOrganizationInput,
  CreateOrganizationInvitationInput,
  DeveloperScope,
  MemberFeatures,
  Organization,
  OrganizationContext,
  OrganizationInvitation,
  OrganizationInvitationCreateResult,
  OrganizationInvitationPage,
  OrganizationInvitationRole,
  OrganizationInvitationStatus,
  OrganizationMember,
  OrganizationMemberPage,
  OrganizationOwnershipTransfer,
  OrganizationPage,
  OrganizationRole,
  TransferOrganizationOwnershipInput,
  UpdateOrganizationInput,
  UpdateOrganizationMemberFeaturesInput,
  UpdateOrganizationMemberInput,
} from '@/features/organization/types';
import {
  MEMBER_FEATURES,
  effectiveMemberFeatures,
} from '@/features/organization/utils/member-features';

const INVITATION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
// Resend quotas, matching the API: per invitation one per minute and five per 24 hours, and 30 per
// organization per hour.
// A new member starts with contacts, templates, and mail apps; broadcasts and API keys wait for a
// manager.
const NEW_MEMBER_FEATURES: MemberFeatures = {
  broadcasts: false,
  contacts: true,
  templates: true,
  api_keys: false,
  mail_clients: true,
  developer: false,
};

const RESEND_COOLDOWN_MS = 60 * 1000;
const RESEND_DAY_MS = 24 * 60 * 60 * 1000;
const RESENDS_PER_DAY = 5;
const ORGANIZATION_RESEND_WINDOW_MS = 60 * 60 * 1000;
const ORGANIZATION_RESENDS_PER_WINDOW = 30;

export type MockOrganizationStoreError =
  | 'invitation_already_pending'
  | 'invitation_email_mismatch'
  | 'invitation_expired'
  | 'invitation_invalid'
  | 'invitation_not_found'
  | 'invitation_resend_rate_limited'
  | 'member_already_exists'
  | 'member_features_fixed'
  | 'developer_scope_invalid'
  | 'member_not_found'
  | 'organization_not_found'
  | 'organization_personal'
  | 'ownership_transfer_required'
  | 'ownership_transfer_target_invalid'
  | 'permission_denied'
  | 'slug_conflict';

interface MockOrganizationStoreDependencies {
  now: () => Date;
  randomUUID: () => string;
  invitationToken: () => string;
}

interface MockOrganizationRecord {
  id: number;
  name: string;
  slug: string;
  /** The user key of a personal space's only member; absent for a team. */
  personalOwner?: string;
  createdAt: string;
  updatedAt: string;
}

interface MockUserRecord {
  key: string;
  id: number;
  email: string;
  username: string;
  nickname: string;
  avatar?: string;
}

interface MockMembershipRecord {
  id: number;
  organizationId: number;
  userKey: string;
  role: OrganizationRole;
  /** Stored grants; they take effect only for the member role, as in the API. */
  features: MemberFeatures;
  /** The developer grant's sending scope; kept only while `developer` is granted. */
  developerScope?: DeveloperScope;
  joinedAt: string;
  updatedAt: string;
}

interface MockInvitationRecord extends OrganizationInvitation {
  token: string;
  /** Grants a roster import chose; the membership starts with them on accept. */
  features?: MemberFeatures;
  /** Epoch milliseconds of accepted resends, oldest first. */
  resends?: number[];
}

export type MockMemberJoinedListener = (
  organizationId: number,
  userId: number,
  email: string
) => void;

export class MockOrganizationStore {
  private organizations: MockOrganizationRecord[];
  private users: MockUserRecord[];
  private memberships: MockMembershipRecord[];
  private invitations: MockInvitationRecord[] = [];
  private nextOrganizationId = 2;
  private nextUserId = 4;
  private nextMembershipId = 4;
  private nextInvitationId = 1;
  private joinListeners: MockMemberJoinedListener[] = [];
  private readonly dependencies: MockOrganizationStoreDependencies;

  constructor(dependencies: Partial<MockOrganizationStoreDependencies> = {}) {
    const randomUUID = dependencies.randomUUID ?? (() => crypto.randomUUID());
    this.dependencies = {
      now: dependencies.now ?? (() => new Date()),
      randomUUID,
      invitationToken:
        dependencies.invitationToken ??
        (() => `oinv_mock.${randomUUID().replaceAll('-', '').toLowerCase()}`),
    };

    const timestamp = this.dependencies.now().toISOString();
    this.organizations = [
      {
        id: 1,
        name: 'Zmail Demo',
        slug: 'zmail-demo',
        createdAt: timestamp,
        updatedAt: timestamp,
      },
    ];
    this.users = [
      mockUser(1, 'demo-admin', 'admin@example.com', 'admin', 'Admin User'),
      mockUser(2, 'demo-operator', 'operator@example.com', 'morgan', 'Morgan Lee'),
      mockUser(3, 'demo-member', 'member@example.com', 'riley', 'Riley Chen'),
    ];
    this.memberships = [
      mockMembership(1, 1, 'demo-admin', 'owner', timestamp),
      mockMembership(2, 1, 'demo-operator', 'admin', timestamp),
      mockMembership(3, 1, 'demo-member', 'member', timestamp),
    ];
  }

  list(actor: AuthUser, page: number, perPage: number): OrganizationPage {
    const memberships = this.memberships.filter(
      (membership) => membership.userKey === actor.id
    );
    const items = memberships.flatMap((membership) => {
      const organization = this.organizationRecord(membership.organizationId);
      return organization ? [this.organizationView(organization, membership.role, membership.features, membership.developerScope)] : [];
    });
    return paginated(items, page, perPage, '/api/organizations');
  }

  get(actor: AuthUser, organizationId: number): Organization | null {
    const membership = this.membershipForActor(actor, organizationId);
    const organization = this.organizationRecord(organizationId);
    return membership && organization
      ? this.organizationView(organization, membership.role, membership.features, membership.developerScope)
      : null;
  }

  create(
    actor: AuthUser,
    input: CreateOrganizationInput
  ): Organization | 'slug_conflict' {
    const slug = input.slug ?? this.generatedSlug();
    if (this.organizations.some((organization) => organization.slug === slug)) {
      return 'slug_conflict';
    }

    this.ensureUser(actor);
    const timestamp = this.dependencies.now().toISOString();
    const organization: MockOrganizationRecord = {
      id: this.nextOrganizationId++,
      name: input.name,
      slug,
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    this.organizations = [organization, ...this.organizations];
    this.memberships = [
      ...this.memberships,
      mockMembership(
        this.nextMembershipId++,
        organization.id,
        actor.id,
        'owner',
        timestamp
      ),
    ];
    return this.organizationView(organization, 'owner', NEW_MEMBER_FEATURES);
  }

  /** Returns the actor's personal space, creating it on the first call. */
  ensurePersonal(actor: AuthUser): { organization: Organization; created: boolean } {
    const existing = this.organizations.find(
      (organization) => organization.personalOwner === actor.id
    );
    if (existing) {
      return {
        organization: this.organizationView(existing, 'owner', NEW_MEMBER_FEATURES),
        created: false,
      };
    }
    const created = this.create(actor, { name: 'Personal' });
    if (created === 'slug_conflict') throw new Error('Generated organization slug collided');
    const record = this.organizationRecord(created.id)!;
    record.personalOwner = actor.id;
    return {
      organization: this.organizationView(record, 'owner', NEW_MEMBER_FEATURES),
      created: true,
    };
  }

  update(
    actor: AuthUser,
    organizationId: number,
    input: UpdateOrganizationInput
  ): Organization | MockOrganizationStoreError {
    const membership = this.membershipForActor(actor, organizationId);
    const organization = this.organizationRecord(organizationId);
    if (!membership || !organization) return 'organization_not_found';
    if (!canManageOrganization(membership.role)) return 'permission_denied';

    organization.name = input.name;
    organization.updatedAt = this.dependencies.now().toISOString();
    return this.organizationView(organization, membership.role, membership.features, membership.developerScope);
  }

  resolveContext(
    actor: AuthUser,
    organizationId: number
  ): OrganizationContext | null {
    const membership = this.membershipForActor(actor, organizationId);
    const organization = this.organizationRecord(organizationId);
    const user = this.userRecord(actor.id);
    if (!membership || !organization || !user) return null;

    return {
      organization_id: organization.id,
      organization_name: organization.name,
      organization_slug: organization.slug,
      membership_id: membership.id,
      user_id: user.id,
      role: membership.role,
      features: effectiveMemberFeatures(membership.role, membership.features),
      developer_scope: developerScopeView(
        membership.role,
        membership.features,
        membership.developerScope
      ),
    };
  }

  listMembers(
    actor: AuthUser,
    organizationId: number,
    page: number,
    perPage: number
  ): OrganizationMemberPage | 'organization_not_found' {
    if (!this.membershipForActor(actor, organizationId)) {
      return 'organization_not_found';
    }
    const items = this.memberships
      .filter((membership) => membership.organizationId === organizationId)
      .flatMap((membership) => {
        const user = this.userRecord(membership.userKey);
        return user ? [memberView(membership, user)] : [];
      });
    return paginated(
      items,
      page,
      perPage,
      `/api/organizations/${organizationId}/members`
    );
  }

  /** User ids of the organization's current members, ascending; for features that grant access. */
  memberUserIds(organizationId: number): number[] {
    return this.memberships
      .filter((membership) => membership.organizationId === organizationId)
      .flatMap((membership) => {
        const user = this.userRecord(membership.userKey);
        return user ? [user.id] : [];
      })
      .sort((left, right) => left - right);
  }

  /**
   * Account emails of the organization's current members by user id, lowercased; only the
   * mailbox import and export mocks read them, as only the API's import and export do.
   */
  memberEmails(organizationId: number): Map<number, string> {
    const emails = new Map<number, string>();
    for (const membership of this.memberships) {
      if (membership.organizationId !== organizationId) continue;
      const user = this.userRecord(membership.userKey);
      if (user) emails.set(user.id, user.email.toLowerCase());
    }
    return emails;
  }

  /** Current members' nicknames, or usernames without one, by user id; for the connection directory mock. */
  memberDisplayNames(organizationId: number): Map<number, string> {
    const names = new Map<number, string>();
    for (const membership of this.memberships) {
      if (membership.organizationId !== organizationId) continue;
      const user = this.userRecord(membership.userKey);
      if (user) names.set(user.id, user.nickname || user.username);
    }
    return names;
  }

  /** The membership id of a user in the organization, or null when they are not a member. */
  membershipIdOf(organizationId: number, userId: number): number | null {
    const membership = this.memberships.find(
      (candidate) =>
        candidate.organizationId === organizationId &&
        this.userRecord(candidate.userKey)?.id === userId
    );
    return membership?.id ?? null;
  }

  changeMemberRole(
    actor: AuthUser,
    organizationId: number,
    memberId: number,
    input: UpdateOrganizationMemberInput
  ): OrganizationMember | MockOrganizationStoreError {
    const actingMembership = this.membershipForActor(actor, organizationId);
    if (!actingMembership) return 'organization_not_found';
    if (actingMembership.role !== 'owner') return 'permission_denied';

    const target = this.membershipRecord(organizationId, memberId);
    if (!target) return 'member_not_found';
    if (target.role === 'owner') return 'ownership_transfer_required';
    const user = this.userRecord(target.userKey);
    if (!user) return 'member_not_found';

    target.role = input.role;
    target.updatedAt = this.dependencies.now().toISOString();
    return memberView(target, user);
  }

  updateMemberFeatures(
    actor: AuthUser,
    organizationId: number,
    memberId: number,
    input: UpdateOrganizationMemberFeaturesInput
  ): OrganizationMember | MockOrganizationStoreError {
    const actingMembership = this.membershipForActor(actor, organizationId);
    if (!actingMembership) return 'organization_not_found';
    if (!canManageOrganization(actingMembership.role)) return 'permission_denied';

    const target = this.membershipRecord(organizationId, memberId);
    if (!target) return 'member_not_found';
    if (target.role !== 'member') return 'member_features_fixed';
    const user = this.userRecord(target.userKey);
    if (!user) return 'member_not_found';

    const next = { ...target.features };
    for (const feature of MEMBER_FEATURES) {
      const granted = input[feature];
      if (granted !== undefined) next[feature] = granted;
    }
    // As in the API: a grant needs a scope, a scope needs a grant, and withdrawing clears it.
    const scope = requestedDeveloperScope(input);
    if (scope && !next.developer) return 'developer_scope_invalid';
    if (next.developer && !scope && !target.developerScope) return 'developer_scope_invalid';
    target.features = next;
    target.developerScope = next.developer ? (scope ?? target.developerScope) : undefined;
    target.updatedAt = this.dependencies.now().toISOString();
    return memberView(target, user);
  }

  removeMember(
    actor: AuthUser,
    organizationId: number,
    memberId: number
  ): true | MockOrganizationStoreError {
    const actingMembership = this.membershipForActor(actor, organizationId);
    if (!actingMembership) return 'organization_not_found';
    const target = this.membershipRecord(organizationId, memberId);
    if (!target) return 'member_not_found';

    if (target.id === actingMembership.id) {
      if (actingMembership.role === 'owner') {
        return 'ownership_transfer_required';
      }
    } else if (!canRemoveMember(actingMembership.role, target.role)) {
      return 'permission_denied';
    }

    this.memberships = this.memberships.filter(
      (membership) => membership.id !== target.id
    );
    return true;
  }

  transferOwnership(
    actor: AuthUser,
    organizationId: number,
    input: TransferOrganizationOwnershipInput
  ): OrganizationOwnershipTransfer | MockOrganizationStoreError {
    const previousOwner = this.membershipForActor(actor, organizationId);
    if (!previousOwner) return 'organization_not_found';
    if (previousOwner.role !== 'owner') return 'permission_denied';

    const newOwner = this.membershipRecord(
      organizationId,
      input.new_owner_member_id
    );
    if (!newOwner || newOwner.id === previousOwner.id || newOwner.role === 'owner') {
      return 'ownership_transfer_target_invalid';
    }
    const previousOwnerUser = this.userRecord(previousOwner.userKey);
    const newOwnerUser = this.userRecord(newOwner.userKey);
    if (!previousOwnerUser || !newOwnerUser) {
      return 'ownership_transfer_target_invalid';
    }

    const timestamp = this.dependencies.now().toISOString();
    previousOwner.role = 'admin';
    previousOwner.updatedAt = timestamp;
    newOwner.role = 'owner';
    newOwner.updatedAt = timestamp;
    return {
      previous_owner: memberView(previousOwner, previousOwnerUser),
      new_owner: memberView(newOwner, newOwnerUser),
    };
  }

  listInvitations(
    actor: AuthUser,
    organizationId: number,
    page: number,
    perPage: number
  ): OrganizationInvitationPage | MockOrganizationStoreError {
    const managerError = this.managerError(actor, organizationId);
    if (managerError) return managerError;

    const items = this.invitations
      .filter((invitation) => invitation.organization_id === organizationId)
      .map((invitation) => publicInvitation(invitation, this.dependencies.now()));
    return paginated(
      items,
      page,
      perPage,
      `/api/organizations/${organizationId}/invitations`
    );
  }

  /**
   * Like the API, returns the new token's accept link once to the inviting manager when a console
   * origin is known; the mock BFF passes the request origin.
   */
  invite(
    actor: AuthUser,
    organizationId: number,
    input: CreateOrganizationInvitationInput,
    consoleOrigin?: string
  ): OrganizationInvitationCreateResult | MockOrganizationStoreError {
    const managerError = this.managerError(actor, organizationId);
    if (managerError) return managerError;
    if (this.organizationRecord(organizationId)?.personalOwner) return 'organization_personal';
    const memberExists = this.memberships.some((membership) => {
      if (membership.organizationId !== organizationId) return false;
      return this.userRecord(membership.userKey)?.email === input.email;
    });
    if (memberExists) return 'member_already_exists';

    const now = this.dependencies.now();
    const alreadyPending = this.invitations.some(
      (invitation) =>
        invitation.organization_id === organizationId &&
        invitation.email === input.email &&
        invitationStatus(invitation, now) === 'pending'
    );
    if (alreadyPending) return 'invitation_already_pending';

    const timestamp = now.toISOString();
    const invitation: MockInvitationRecord = {
      id: this.nextInvitationId++,
      organization_id: organizationId,
      email: input.email,
      role: input.role,
      status: 'pending',
      expires_at: new Date(now.getTime() + INVITATION_TTL_MS).toISOString(),
      email_send_status: 'not_configured',
      email_attempted_at: timestamp,
      created_at: timestamp,
      updated_at: timestamp,
      token: this.dependencies.invitationToken(),
    };
    this.invitations = [invitation, ...this.invitations];
    return {
      invitation: publicInvitation(invitation, now),
      email_send_status: 'not_configured',
      ...(consoleOrigin
        ? { invitation_url: `${consoleOrigin}/invite#${encodeURIComponent(invitation.token)}` }
        : {}),
    };
  }

  /** The pending invitation of `email` (lowercased) to the organization, or null. */
  pendingInvitationIdFor(organizationId: number, email: string): number | null {
    const now = this.dependencies.now();
    return (
      this.invitations.find(
        (invitation) =>
          invitation.organization_id === organizationId &&
          invitation.email === email &&
          invitationStatus(invitation, now) === 'pending'
      )?.id ?? null
    );
  }

  /**
   * The roster import's invitation, as the API's `InviteRosterMember`: the caller checked the
   * manager, member, and pending invitation first. The membership starts with `features`.
   */
  inviteRosterMember(
    organizationId: number,
    email: string,
    role: OrganizationInvitationRole,
    // Invitations never carry developer access; a manager grants it after the member joins.
    features: Omit<MemberFeatures, 'developer'>
  ): { id: number; email_send_status: 'not_configured' } {
    const now = this.dependencies.now();
    const timestamp = now.toISOString();
    const invitation: MockInvitationRecord = {
      id: this.nextInvitationId++,
      organization_id: organizationId,
      email,
      role,
      status: 'pending',
      expires_at: new Date(now.getTime() + INVITATION_TTL_MS).toISOString(),
      email_send_status: 'not_configured',
      email_attempted_at: timestamp,
      created_at: timestamp,
      updated_at: timestamp,
      token: this.dependencies.invitationToken(),
      features: { ...features, developer: false },
    };
    this.invitations = [invitation, ...this.invitations];
    return { id: invitation.id, email_send_status: 'not_configured' };
  }

  /** Called after an invitation is accepted, like the API's `member_joined` event. */
  onMemberJoined(listener: MockMemberJoinedListener): void {
    this.joinListeners.push(listener);
  }

  resendInvitation(
    actor: AuthUser,
    organizationId: number,
    invitationId: number
  ): OrganizationInvitationCreateResult | MockOrganizationStoreError {
    const managerError = this.managerError(actor, organizationId);
    if (managerError) return managerError;
    const now = this.dependencies.now();
    const invitation = this.invitations.find(
      (candidate) =>
        candidate.organization_id === organizationId &&
        candidate.id === invitationId
    );
    if (!invitation || invitationStatus(invitation, now) !== 'pending') {
      return 'invitation_not_found';
    }
    if (this.resendRetryAfterSeconds(invitation, now.getTime()) > 0) {
      return 'invitation_resend_rate_limited';
    }
    invitation.resends = [...(invitation.resends ?? []), now.getTime()];
    // The mock has no mailer: like the API without one, it keeps the token and expiry, so no new
    // link is minted or returned.
    const timestamp = now.toISOString();
    invitation.email_send_status = 'not_configured';
    invitation.email_attempted_at = timestamp;
    invitation.updated_at = timestamp;
    return {
      invitation: publicInvitation(invitation, now),
      email_send_status: 'not_configured',
    };
  }

  /** Seconds until the invitation may be resent; 0 when it may be resent now or is unknown. */
  invitationResendRetryAfter(organizationId: number, invitationId: number): number {
    const invitation = this.invitations.find(
      (candidate) =>
        candidate.organization_id === organizationId &&
        candidate.id === invitationId
    );
    return invitation
      ? this.resendRetryAfterSeconds(invitation, this.dependencies.now().getTime())
      : 0;
  }

  private resendRetryAfterSeconds(invitation: MockInvitationRecord, now: number): number {
    const own = (invitation.resends ?? []).filter((at) => now - at < RESEND_DAY_MS);
    let availableAt = 0;
    const latest = own.at(-1);
    if (latest !== undefined) availableAt = latest + RESEND_COOLDOWN_MS;
    const oldest = own[0];
    if (own.length >= RESENDS_PER_DAY && oldest !== undefined) {
      availableAt = Math.max(availableAt, oldest + RESEND_DAY_MS);
    }
    const organization = this.invitations
      .filter((candidate) => candidate.organization_id === invitation.organization_id)
      .flatMap((candidate) => candidate.resends ?? [])
      .filter((at) => now - at < ORGANIZATION_RESEND_WINDOW_MS)
      .sort((a, b) => a - b);
    if (organization.length >= ORGANIZATION_RESENDS_PER_WINDOW) {
      const first = organization[organization.length - ORGANIZATION_RESENDS_PER_WINDOW];
      if (first !== undefined) {
        availableAt = Math.max(availableAt, first + ORGANIZATION_RESEND_WINDOW_MS);
      }
    }
    return Math.max(0, Math.ceil((availableAt - now) / 1000));
  }

  revokeInvitation(
    actor: AuthUser,
    organizationId: number,
    invitationId: number
  ): true | MockOrganizationStoreError {
    const managerError = this.managerError(actor, organizationId);
    if (managerError) return managerError;
    const invitation = this.invitations.find(
      (candidate) =>
        candidate.organization_id === organizationId &&
        candidate.id === invitationId
    );
    if (!invitation || invitationStatus(invitation, this.dependencies.now()) !== 'pending') {
      return 'invitation_not_found';
    }
    invitation.status = 'revoked';
    invitation.updated_at = this.dependencies.now().toISOString();
    return true;
  }

  acceptInvitation(
    actor: AuthUser,
    input: AcceptOrganizationInvitationInput
  ): Organization | MockOrganizationStoreError {
    const invitation = this.invitations.find(
      (candidate) => candidate.token === input.token
    );
    if (!invitation) return 'invitation_invalid';
    const status = invitationStatus(invitation, this.dependencies.now());
    if (status === 'expired') return 'invitation_expired';
    if (status !== 'pending') return 'invitation_invalid';

    const user = this.ensureUser(actor);
    if (user.email !== invitation.email) return 'invitation_email_mismatch';
    if (this.membershipForActor(actor, invitation.organization_id)) {
      return 'member_already_exists';
    }
    const organization = this.organizationRecord(invitation.organization_id);
    if (!organization) return 'invitation_invalid';

    const timestamp = this.dependencies.now().toISOString();
    invitation.status = 'accepted';
    invitation.updated_at = timestamp;
    const membership = mockMembership(
      this.nextMembershipId++,
      invitation.organization_id,
      actor.id,
      invitation.role,
      timestamp
    );
    const features = invitation.features ?? NEW_MEMBER_FEATURES;
    membership.features = { ...features };
    this.memberships = [...this.memberships, membership];
    for (const listener of this.joinListeners) {
      listener(invitation.organization_id, user.id, user.email.toLowerCase());
    }
    return this.organizationView(organization, invitation.role, features);
  }

  private managerError(
    actor: AuthUser,
    organizationId: number
  ): 'organization_not_found' | 'permission_denied' | null {
    const membership = this.membershipForActor(actor, organizationId);
    if (!membership) return 'organization_not_found';
    return canManageOrganization(membership.role) ? null : 'permission_denied';
  }

  private ensureUser(actor: AuthUser): MockUserRecord {
    const existing = this.userRecord(actor.id);
    if (existing) return existing;
    const user = mockUser(
      this.nextUserId++,
      actor.id,
      actor.email.toLowerCase(),
      usernameFromActor(actor),
      actor.name
    );
    this.users = [...this.users, user];
    return user;
  }

  private userRecord(key: string): MockUserRecord | undefined {
    return this.users.find((user) => user.key === key);
  }

  private organizationRecord(id: number): MockOrganizationRecord | undefined {
    return this.organizations.find((organization) => organization.id === id);
  }

  private membershipForActor(
    actor: AuthUser,
    organizationId: number
  ): MockMembershipRecord | undefined {
    return this.memberships.find(
      (membership) =>
        membership.organizationId === organizationId &&
        membership.userKey === actor.id
    );
  }

  private membershipRecord(
    organizationId: number,
    memberId: number
  ): MockMembershipRecord | undefined {
    return this.memberships.find(
      (membership) =>
        membership.organizationId === organizationId && membership.id === memberId
    );
  }

  private organizationView(
    organization: MockOrganizationRecord,
    role: OrganizationRole,
    features: MemberFeatures,
    developerScope?: DeveloperScope
  ): Organization {
    return {
      id: organization.id,
      name: organization.name,
      slug: organization.slug,
      kind: organization.personalOwner ? 'personal' : 'team',
      role,
      features: effectiveMemberFeatures(role, features),
      developer_scope: developerScopeView(role, features, developerScope),
      created_at: organization.createdAt,
      updated_at: organization.updatedAt,
    };
  }

  private generatedSlug(): string {
    const suffix = this.dependencies
      .randomUUID()
      .replace(/[^a-z0-9]/gi, '')
      .toLowerCase();
    return `org-${suffix.slice(0, 24)}`;
  }
}

export const mockOrganizationStore = new MockOrganizationStore();

function mockUser(
  id: number,
  key: string,
  email: string,
  username: string,
  nickname: string
): MockUserRecord {
  return { id, key, email, username, nickname };
}

function mockMembership(
  id: number,
  organizationId: number,
  userKey: string,
  role: OrganizationRole,
  timestamp: string
): MockMembershipRecord {
  return {
    id,
    organizationId,
    userKey,
    role,
    features: { ...NEW_MEMBER_FEATURES },
    joinedAt: timestamp,
    updatedAt: timestamp,
  };
}

function requestedDeveloperScope(
  input: UpdateOrganizationMemberFeaturesInput
): DeveloperScope | undefined {
  if (input.developer_all_domains) return { all_domains: true, domains: [] };
  if (input.developer_domains?.length) {
    const domains = [...new Set(input.developer_domains.map(name => name.trim().toLowerCase()))];
    return { all_domains: false, domains: domains.sort() };
  }
  return undefined;
}

function developerScopeView(
  role: OrganizationRole,
  features: MemberFeatures,
  scope: DeveloperScope | undefined
): DeveloperScope | null {
  if (role !== 'member' || !features.developer || !scope) return null;
  return { all_domains: scope.all_domains, domains: [...scope.domains] };
}

function memberView(
  membership: MockMembershipRecord,
  user: MockUserRecord
): OrganizationMember {
  return {
    id: membership.id,
    user_id: user.id,
    username: user.username,
    nickname: user.nickname,
    ...(user.avatar ? { avatar: user.avatar } : {}),
    role: membership.role,
    features: effectiveMemberFeatures(membership.role, membership.features),
    developer_scope: developerScopeView(
      membership.role,
      membership.features,
      membership.developerScope
    ),
    joined_at: membership.joinedAt,
    updated_at: membership.updatedAt,
  };
}

function publicInvitation(
  invitation: MockInvitationRecord,
  now: Date
): OrganizationInvitation {
  return {
    id: invitation.id,
    organization_id: invitation.organization_id,
    email: invitation.email,
    role: invitation.role,
    status: invitationStatus(invitation, now),
    expires_at: invitation.expires_at,
    email_send_status: invitation.email_send_status,
    email_attempted_at: invitation.email_attempted_at,
    created_at: invitation.created_at,
    updated_at: invitation.updated_at,
  };
}

function invitationStatus(
  invitation: MockInvitationRecord,
  now: Date
): OrganizationInvitationStatus {
  if (invitation.status === 'accepted' || invitation.status === 'revoked') {
    return invitation.status;
  }
  return now.getTime() >= Date.parse(invitation.expires_at)
    ? 'expired'
    : 'pending';
}

function canManageOrganization(role: OrganizationRole): boolean {
  return role === 'owner' || role === 'admin';
}

function canRemoveMember(
  actorRole: OrganizationRole,
  targetRole: OrganizationRole
): boolean {
  if (actorRole === 'owner') return targetRole !== 'owner';
  return actorRole === 'admin' && targetRole === 'member';
}

function usernameFromActor(actor: AuthUser): string {
  const local = actor.email.split('@', 1)[0]?.replace(/[^a-z0-9_-]/gi, '');
  return local || `user-${actor.id.slice(0, 12)}`;
}

function paginated<T>(
  values: T[],
  page: number,
  perPage: number,
  path: string
): { items: T[]; meta: OrganizationPage['meta']; links: OrganizationPage['links'] } {
  const start = (page - 1) * perPage;
  const total = values.length;
  const lastPage = Math.max(1, Math.ceil(total / perPage));
  const items = values.slice(start, start + perPage);
  const from = items.length === 0 ? 0 : start + 1;
  const to = items.length === 0 ? 0 : start + items.length;

  return {
    items,
    meta: {
      current_page: page,
      per_page: perPage,
      total,
      last_page: lastPage,
      from,
      to,
    },
    links: {
      first: paginationLink(path, 1, perPage),
      last: paginationLink(path, lastPage, perPage),
      prev: page > 1 ? paginationLink(path, page - 1, perPage) : null,
      next: page < lastPage ? paginationLink(path, page + 1, perPage) : null,
    },
  };
}

function paginationLink(path: string, page: number, perPage: number): string {
  return `${path}?page=${page}&per_page=${perPage}`;
}
