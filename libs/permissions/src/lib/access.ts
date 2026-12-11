import {
  Organization,
  PlatformRoles,
  UserAccount,
} from '@freight-platform/models';

/**
 * What a page or control requires. All listed items are required (AND).
 * Mirrors the backend's two separate authorization scopes:
 * - platform: global roles/permissions of the account (`UserDto.roles/permissions`);
 * - organization: the caller's membership in the *active* organization
 *   (`OrganizationDto.membership.permissions`).
 */
export interface AccessRequirement {
  readonly platformRoles?: readonly string[];
  readonly platformPermissions?: readonly string[];
  /** An active organization is required (any membership). */
  readonly organization?: boolean;
  /** Permissions required in the active organization; implies `organization`. */
  readonly organizationPermissions?: readonly string[];
}

export type AccessDecision =
  | 'granted'
  /** No session: sign in first. */
  | 'unauthenticated'
  /** Signed in, but the platform roles/permissions or organization permissions are missing. */
  | 'forbidden'
  /** Signed in, but the user has no active organization. */
  | 'organization-required';

/**
 * The part of an organization that access decisions read: the caller's own
 * membership there (`OrganizationDto.membership`). Any `Organization` fits.
 */
export type OrganizationScope = Pick<Organization, 'membership'>;

export interface AccessSubject {
  readonly user: UserAccount | null;
  /**
   * The organization the organization requirements are checked against: the
   * active organization for `AccessControl.decide`, the viewed one for
   * `evaluateOrganizationAccess`.
   */
  readonly activeOrganization: OrganizationScope | null;
}

/**
 * Pure access decision. This is a UX convenience only: the API authorizes every
 * request itself and remains the authority.
 *
 * As in the backend, a platform administrator gets **no** implicit
 * organization access: `PLATFORM_ADMIN` does not satisfy organization requirements.
 */
export function evaluateAccess(
  subject: AccessSubject,
  requirement: AccessRequirement,
): AccessDecision {
  const { user, activeOrganization } = subject;
  if (!user) {
    return 'unauthenticated';
  }
  if (
    !includesAll(user.roles, requirement.platformRoles) ||
    !includesAll(user.permissions, requirement.platformPermissions)
  ) {
    return 'forbidden';
  }
  if (!requiresOrganization(requirement)) {
    return 'granted';
  }
  if (!activeOrganization) {
    return 'organization-required';
  }
  return includesAll(
    activeOrganization.membership.permissions,
    requirement.organizationPermissions,
  )
    ? 'granted'
    : 'forbidden';
}

export function requiresOrganization(requirement: AccessRequirement): boolean {
  return (
    requirement.organization === true ||
    (requirement.organizationPermissions?.length ?? 0) > 0
  );
}

/** Whether the account holds the global `PLATFORM_ADMIN` role. */
export function isPlatformAdmin(user: UserAccount | null): boolean {
  return user?.roles.includes(PlatformRoles.PlatformAdmin) ?? false;
}

/** Requirement of the administration application. */
export const PLATFORM_ADMIN_ACCESS: AccessRequirement = {
  platformRoles: [PlatformRoles.PlatformAdmin],
};

function includesAll(
  held: readonly string[],
  required: readonly string[] | undefined,
): boolean {
  return (required ?? []).every((item) => held.includes(item));
}
