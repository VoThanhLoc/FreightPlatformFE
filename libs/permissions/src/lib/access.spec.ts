import {
  IdentityPermissions,
  OrganizationPermissions,
  PlatformRoles,
} from '@freight-platform/models';
import {
  anOrganization,
  aPlatformAdmin,
  aUser,
} from '@freight-platform/models/testing';
import {
  evaluateAccess,
  isPlatformAdmin,
  PLATFORM_ADMIN_ACCESS,
  requiresOrganization,
} from './access';

const dispatcherOrg = anOrganization(); // DISPATCHER: ORGANIZATION.READ, MEMBER.READ, ADDRESS.READ

describe('evaluateAccess', () => {
  it('requires a signed-in user for every requirement', () => {
    expect(evaluateAccess({ user: null, activeOrganization: null }, {})).toBe(
      'unauthenticated',
    );
    expect(
      evaluateAccess(
        { user: null, activeOrganization: dispatcherOrg },
        PLATFORM_ADMIN_ACCESS,
      ),
    ).toBe('unauthenticated');
  });

  it('grants an empty requirement to any signed-in user', () => {
    expect(
      evaluateAccess({ user: aUser(), activeOrganization: null }, {}),
    ).toBe('granted');
  });

  it('checks global roles and permissions', () => {
    const admin = { user: aPlatformAdmin(), activeOrganization: null };
    const member = { user: aUser(), activeOrganization: dispatcherOrg };

    expect(evaluateAccess(admin, PLATFORM_ADMIN_ACCESS)).toBe('granted');
    expect(
      evaluateAccess(admin, {
        platformPermissions: [IdentityPermissions.UserRead],
      }),
    ).toBe('granted');
    expect(evaluateAccess(member, PLATFORM_ADMIN_ACCESS)).toBe('forbidden');
    expect(
      evaluateAccess(member, {
        platformPermissions: [IdentityPermissions.UserRead],
      }),
    ).toBe('forbidden');
  });

  it('distinguishes a missing active organization from a missing permission', () => {
    const withoutOrganization = { user: aUser(), activeOrganization: null };
    const withOrganization = {
      user: aUser(),
      activeOrganization: dispatcherOrg,
    };

    expect(evaluateAccess(withoutOrganization, { organization: true })).toBe(
      'organization-required',
    );
    expect(
      evaluateAccess(withoutOrganization, {
        organizationPermissions: [OrganizationPermissions.MemberRead],
      }),
    ).toBe('organization-required');
    expect(evaluateAccess(withOrganization, { organization: true })).toBe(
      'granted',
    );
    expect(
      evaluateAccess(withOrganization, {
        organizationPermissions: [OrganizationPermissions.MemberRead],
      }),
    ).toBe('granted');
    expect(
      evaluateAccess(withOrganization, {
        organizationPermissions: [OrganizationPermissions.MemberManage],
      }),
    ).toBe('forbidden');
  });

  it('requires every listed permission', () => {
    const subject = { user: aUser(), activeOrganization: dispatcherOrg };
    expect(
      evaluateAccess(subject, {
        organizationPermissions: [
          OrganizationPermissions.MemberRead,
          OrganizationPermissions.DocumentRead,
        ],
      }),
    ).toBe('forbidden');
  });

  it('evaluates only the active organization, not other memberships', () => {
    const owner = anOrganization({
      id: 'other',
      membership: {
        memberId: 'm',
        roles: ['OWNER'],
        permissions: [OrganizationPermissions.MemberManage],
      },
    });
    // The user owns `owner`, but acts for the dispatcher organization.
    expect(
      evaluateAccess(
        { user: aUser(), activeOrganization: dispatcherOrg },
        {
          organizationPermissions: [OrganizationPermissions.MemberManage],
        },
      ),
    ).toBe('forbidden');
    expect(
      evaluateAccess(
        { user: aUser(), activeOrganization: owner },
        {
          organizationPermissions: [OrganizationPermissions.MemberManage],
        },
      ),
    ).toBe('granted');
  });

  it('gives a platform administrator no implicit organization access', () => {
    const admin = aPlatformAdmin();
    expect(
      evaluateAccess(
        { user: admin, activeOrganization: null },
        { organization: true },
      ),
    ).toBe('organization-required');
    expect(
      evaluateAccess(
        { user: admin, activeOrganization: dispatcherOrg },
        {
          organizationPermissions: [OrganizationPermissions.OrganizationUpdate],
        },
      ),
    ).toBe('forbidden');
  });
});

describe('access helpers', () => {
  it('detects platform administrators by the PLATFORM_ADMIN role', () => {
    expect(isPlatformAdmin(aPlatformAdmin())).toBe(true);
    expect(
      isPlatformAdmin(aUser({ permissions: [IdentityPermissions.UserRead] })),
    ).toBe(false);
    expect(isPlatformAdmin(null)).toBe(false);
    expect(PLATFORM_ADMIN_ACCESS.platformRoles).toEqual([
      PlatformRoles.PlatformAdmin,
    ]);
  });

  it('knows which requirements involve an organization', () => {
    expect(requiresOrganization({})).toBe(false);
    expect(requiresOrganization(PLATFORM_ADMIN_ACCESS)).toBe(false);
    expect(requiresOrganization({ organization: true })).toBe(true);
    expect(requiresOrganization({ organizationPermissions: ['X'] })).toBe(true);
  });
});
