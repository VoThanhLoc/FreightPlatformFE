import {
  Organization,
  OrganizationMember,
  OrganizationPermissions,
  OrganizationRole,
} from '@freight-platform/models';
import {
  acceptsChanges,
  canGrantRole,
  canManageMember,
  grantableRoles,
  membershipAllows,
} from '@freight-platform/permissions';
import { sameId } from './organization-labels';

/** The role changes the viewer may make on one member. */
export interface RoleChanges {
  /** Whether the member's roles may be changed at all (see {@link availableRoleChanges}). */
  readonly allowed: boolean;
  /** Roles the member does not hold that may be assigned, highest rank first. */
  readonly assignable: readonly OrganizationRole[];
  /** Role codes the member holds that may be removed (none while they hold one). */
  readonly removable: readonly string[];
}

const NONE: RoleChanges = { allowed: false, assignable: [], removable: [] };

/**
 * The role assignments and removals the viewer may make on `member`, mirroring
 * `MemberRolesHandler` and the domain rules, so that no request is sent that
 * the API is known to refuse. Nothing is offered unless:
 * - the viewed organization's own membership holds ORGANIZATIONS.ROLE.ASSIGN
 *   (decision B1; never role names; otherwise 403 `Organization.Forbidden`),
 * - the organization is ACTIVE (otherwise 422 `Organization.NotActive`),
 * - the member is current: ACTIVE or SUSPENDED (`FindMember` skips REMOVED
 *   members: 404 `OrganizationMember.NotFound`),
 * - the member is someone else (422 `OrganizationMember.CannotManageSelf`)
 *   ranked strictly below the viewer (403 `OrganizationMember.NotManageable`;
 *   so the OWNER is never offered, and unknown role codes rank 0),
 *
 * with the ranks of `GET /api/organizations/{id}/roles`. Then a role may be
 * assigned or removed only if it is not OWNER and ranks strictly below the
 * viewer (403 `OrganizationRole.NotGrantable`); held roles are not offered for
 * assignment, nor absent ones for removal (both would be no-ops), and the last
 * role is never offered for removal (422 `OrganizationMember.RoleRequired`).
 * `roles` is `null` while not loaded: nothing is offered. The API stays the
 * authority.
 */
export function availableRoleChanges(
  organization: Organization | null,
  member: OrganizationMember | null,
  roles: readonly OrganizationRole[] | null,
): RoleChanges {
  if (
    !organization ||
    !member ||
    !roles ||
    !mayAssignRoles(organization) ||
    member.status === 'REMOVED' ||
    sameId(member.id, organization.membership.memberId) ||
    !canManageMember(organization.membership, member, roles)
  ) {
    return NONE;
  }
  const actor = organization.membership.roles;
  return {
    allowed: true,
    assignable: grantableRoles(actor, roles).filter(
      (role) => !member.roles.includes(role.code),
    ),
    removable:
      member.roles.length > 1
        ? member.roles.filter((code) => canGrantRole(actor, code, roles))
        : [],
  };
}

/** Whether the viewer could ever change a member's roles here (the roles are worth loading). */
export function mayAssignRoles(organization: Organization | null): boolean {
  return (
    !!organization &&
    acceptsChanges(organization) &&
    membershipAllows(
      organization.membership,
      OrganizationPermissions.RoleAssign,
    )
  );
}
