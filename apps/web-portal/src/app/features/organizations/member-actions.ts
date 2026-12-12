import {
  Organization,
  OrganizationMember,
  OrganizationPermissions,
  OrganizationRole,
} from '@freight-platform/models';
import {
  acceptsChanges,
  canManageMember,
  membershipAllows,
} from '@freight-platform/permissions';
import { sameId } from './organization-labels';

/** Status changes on a member (`ChangeMemberStatusHandler`). */
export type MemberAction = 'suspend' | 'reactivate' | 'remove';

/**
 * The status changes the viewer may make on `member`, mirroring
 * `ChangeMemberStatusHandler` and the domain rules, so that no request is sent
 * that the API is known to refuse. Nothing is offered unless:
 * - the viewed organization's own membership holds ORGANIZATIONS.MEMBER.MANAGE
 *   (decision B1; never role names),
 * - the organization is ACTIVE (otherwise 422 `Organization.NotActive`),
 * - the member is someone else (422 `OrganizationMember.CannotManageSelf`)
 *   ranked strictly below the viewer, with the ranks of
 *   `GET /api/organizations/{id}/roles` (403 `OrganizationMember.NotManageable`;
 *   so the OWNER is never offered, and unknown role codes rank 0).
 *
 * Then ACTIVE members may be suspended or removed, SUSPENDED ones reactivated
 * or removed, REMOVED ones nothing. `roles` is `null` while not loaded: nothing
 * is offered. The API stays the authority.
 */
export function availableMemberActions(
  organization: Organization | null,
  member: OrganizationMember | null,
  roles: readonly OrganizationRole[] | null,
): readonly MemberAction[] {
  if (
    !organization ||
    !member ||
    !roles ||
    !acceptsChanges(organization) ||
    !membershipAllows(
      organization.membership,
      OrganizationPermissions.MemberManage,
    ) ||
    sameId(member.id, organization.membership.memberId) ||
    !canManageMember(organization.membership, member, roles)
  ) {
    return [];
  }
  switch (member.status) {
    case 'ACTIVE':
      return ['suspend', 'remove'];
    case 'SUSPENDED':
      return ['reactivate', 'remove'];
    default:
      return [];
  }
}

/** Whether the viewer could ever change a member here (the roles are worth loading). */
export function mayManageMembers(organization: Organization | null): boolean {
  return (
    !!organization &&
    acceptsChanges(organization) &&
    membershipAllows(
      organization.membership,
      OrganizationPermissions.MemberManage,
    )
  );
}
