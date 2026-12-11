import {
  Organization,
  OrganizationMember,
  OrganizationMembership,
  OrganizationPermissions,
  OrganizationRole,
  OrganizationRoles,
  UserAccount,
} from '@freight-platform/models';
import {
  AccessDecision,
  AccessRequirement,
  evaluateAccess,
  OrganizationScope,
} from './access';

// Access to a *specific* organization: the one a page shows, which need not be
// the active organization (decision B1: opening an organization never changes
// the active one). Everything here reads only what it is given; nothing reads
// `OrganizationContext`. Like the rest of this library it only decides what
// the UI offers: the API authorizes every request on its own.

/**
 * `evaluateAccess` against the organization being viewed instead of the active
 * one: organization requirements are checked against `organization.membership`
 * (from `GET /api/organizations/{id}`), platform requirements against the
 * account. `null` (not loaded, or not a member) never grants an organization
 * requirement, and `PLATFORM_ADMIN` never stands in for a membership.
 */
export function evaluateOrganizationAccess(
  user: UserAccount | null,
  organization: OrganizationScope | null,
  requirement: AccessRequirement,
): AccessDecision {
  return evaluateAccess(
    { user, activeOrganization: organization },
    requirement,
  );
}

/** Whether the membership holds every one of `permissions`. */
export function membershipAllows(
  membership: OrganizationMembership | null | undefined,
  ...permissions: readonly string[]
): boolean {
  return (
    !!membership && permissions.every((p) => membership.permissions.includes(p))
  );
}

/**
 * Whether the organization accepts changes: only `ACTIVE` organizations do
 * (others answer 422 `Organization.NotActive`; reads stay allowed).
 */
export function acceptsChanges(
  organization: Pick<Organization, 'status'> | null | undefined,
): boolean {
  return organization?.status === 'ACTIVE';
}

// ---- Ranks -----------------------------------------------------------------
// The backend's escalation rules (OrganizationRolePolicy), evaluated with the
// ranks the roles endpoint returns (`GET /api/organizations/{id}/roles`) rather
// than numbers copied into the frontend.

/** Highest rank among `roleCodes`; 0 when none of them is a known role. */
export function rankOf(
  roleCodes: readonly string[],
  roles: readonly OrganizationRole[],
): number {
  return roleCodes.reduce(
    (highest, code) =>
      Math.max(highest, roles.find((role) => role.code === code)?.rank ?? 0),
    0,
  );
}

/**
 * Whether an actor holding `actorRoleCodes` may grant or revoke `roleCode`
 * (assignment, removal or on an invitation): the role exists, is not OWNER
 * (moved only by an ownership transfer) and ranks strictly below the actor.
 */
export function canGrantRole(
  actorRoleCodes: readonly string[],
  roleCode: string,
  roles: readonly OrganizationRole[],
): boolean {
  const role = roles.find((r) => r.code === roleCode);
  return (
    !!role &&
    role.code !== OrganizationRoles.Owner &&
    rankOf(actorRoleCodes, roles) > role.rank
  );
}

/** The roles an actor may grant, in the order of `roles` (highest rank first). */
export function grantableRoles(
  actorRoleCodes: readonly string[],
  roles: readonly OrganizationRole[],
): readonly OrganizationRole[] {
  return roles.filter((role) => canGrantRole(actorRoleCodes, role.code, roles));
}

/**
 * Whether the actor may suspend, reactivate, remove or change the roles of
 * `target`: never themselves, and only members ranked strictly below them.
 * The permission itself (MEMBER.MANAGE or ROLE.ASSIGN) is checked separately.
 */
export function canManageMember(
  actor: Pick<OrganizationMembership, 'memberId' | 'roles'>,
  target: Pick<OrganizationMember, 'id' | 'roles'>,
  roles: readonly OrganizationRole[],
): boolean {
  return (
    actor.memberId !== target.id &&
    rankOf(actor.roles, roles) > rankOf(target.roles, roles)
  );
}

/** Whether the actor may revoke an invitation: they must be able to grant every role on it. */
export function canRevokeInvitation(
  actorRoleCodes: readonly string[],
  invitationRoleCodes: readonly string[],
  roles: readonly OrganizationRole[],
): boolean {
  return invitationRoleCodes.every((code) =>
    canGrantRole(actorRoleCodes, code, roles),
  );
}

/**
 * Whether the actor may transfer ownership to `target`: they hold
 * OWNERSHIP.TRANSFER (OWNER), and the target is another, active member.
 */
export function canTransferOwnershipTo(
  actor: OrganizationMembership,
  target: Pick<OrganizationMember, 'id' | 'status'>,
): boolean {
  return (
    membershipAllows(actor, OrganizationPermissions.OwnershipTransfer) &&
    actor.memberId !== target.id &&
    target.status === 'ACTIVE'
  );
}
