import { HttpTestingController } from '@angular/common/http/testing';
import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { OrganizationContext } from '@freight-platform/auth';
import {
  provideAuthTesting,
  respondWithOrganizations,
  signInForTest as signIn,
} from '@freight-platform/auth/testing';
import {
  Organization,
  OrganizationPermissions as P,
  OrganizationRoles as R,
} from '@freight-platform/models';
import {
  aMember,
  aMembership,
  anOrganization,
  aPlatformAdmin,
  aUser,
  theDefaultOrganizationRoles,
} from '@freight-platform/models/testing';
import { AccessRequirement, PLATFORM_ADMIN_ACCESS } from './access';
import { AccessControl } from './access-control';
import { IfOrganizationAllowed } from './if-organization-allowed';
import {
  acceptsChanges,
  canGrantRole,
  canManageMember,
  canRevokeInvitation,
  canTransferOwnershipTo,
  evaluateOrganizationAccess,
  grantableRoles,
  membershipAllows,
  rankOf,
} from './organization-access';

const roles = theDefaultOrganizationRoles();

/**
 * FreightPlatformBE `OrganizationRolePolicy.Matrix` / docs/business/organizations.md
 * "Permission matrix", written out independently of the fixture so both are checked.
 */
const MATRIX: Record<string, readonly string[]> = {
  [P.OrganizationRead]: [
    'OWNER',
    'ADMIN',
    'MANAGER',
    'DISPATCHER',
    'ACCOUNTANT',
    'DRIVER',
    'MEMBER',
  ],
  [P.OrganizationUpdate]: ['OWNER', 'ADMIN'],
  [P.MemberRead]: ['OWNER', 'ADMIN', 'MANAGER', 'DISPATCHER'],
  [P.MemberManage]: ['OWNER', 'ADMIN'],
  [P.RoleAssign]: ['OWNER', 'ADMIN'],
  [P.OwnershipTransfer]: ['OWNER'],
  [P.InvitationRead]: ['OWNER', 'ADMIN', 'MANAGER'],
  [P.InvitationManage]: ['OWNER', 'ADMIN', 'MANAGER'],
  [P.DocumentRead]: ['OWNER', 'ADMIN', 'MANAGER', 'ACCOUNTANT'],
  [P.DocumentManage]: ['OWNER', 'ADMIN'],
  [P.AddressRead]: [
    'OWNER',
    'ADMIN',
    'MANAGER',
    'DISPATCHER',
    'ACCOUNTANT',
    'DRIVER',
    'MEMBER',
  ],
  [P.AddressManage]: ['OWNER', 'ADMIN', 'MANAGER'],
};
const ALL_ROLES = Object.values(R);

function orgWith(id: string, roleCodes: readonly string[]): Organization {
  return anOrganization({ id, membership: aMembership(roleCodes) });
}

describe('organization-scoped access', () => {
  describe('evaluateOrganizationAccess', () => {
    const user = aUser();

    it.each(
      Object.entries(MATRIX).flatMap(([permission, allowed]) =>
        ALL_ROLES.map(
          (role) => [role, permission, allowed.includes(role)] as const,
        ),
      ),
    )('%s holds %s: %s (backend matrix)', (role, permission, allowed) => {
      expect(
        evaluateOrganizationAccess(user, orgWith('org', [role]), {
          organizationPermissions: [permission],
        }),
      ).toBe(allowed ? 'granted' : 'forbidden');
    });

    it('uses the union of several roles', () => {
      const organization = orgWith('org', ['DISPATCHER', 'ACCOUNTANT']);
      expect(
        evaluateOrganizationAccess(user, organization, {
          organizationPermissions: [P.MemberRead, P.DocumentRead],
        }),
      ).toBe('granted');
      expect(
        evaluateOrganizationAccess(user, organization, {
          organizationPermissions: [P.MemberRead, P.DocumentManage],
        }),
      ).toBe('forbidden');
    });

    it('evaluates each organization against its own membership', () => {
      const a = orgWith('org-a', ['OWNER']);
      const b = orgWith('org-b', ['MEMBER']);
      const update = { organizationPermissions: [P.OrganizationUpdate] };
      expect(evaluateOrganizationAccess(user, a, update)).toBe('granted');
      expect(evaluateOrganizationAccess(user, b, update)).toBe('forbidden');
    });

    it('never grants an organization requirement without a membership', () => {
      expect(
        evaluateOrganizationAccess(user, null, { organization: true }),
      ).toBe('organization-required');
      expect(
        evaluateOrganizationAccess(user, null, {
          organizationPermissions: [P.OrganizationRead],
        }),
      ).toBe('organization-required');
    });

    it('requires a session', () => {
      expect(
        evaluateOrganizationAccess(null, orgWith('org', ['OWNER']), {
          organizationPermissions: [P.OrganizationRead],
        }),
      ).toBe('unauthenticated');
    });

    it('does not let PLATFORM_ADMIN stand in for an organization membership', () => {
      const admin = aPlatformAdmin();
      expect(
        evaluateOrganizationAccess(admin, null, {
          organizationPermissions: [P.OrganizationRead],
        }),
      ).toBe('organization-required');
      expect(
        evaluateOrganizationAccess(admin, orgWith('org', ['MEMBER']), {
          organizationPermissions: [P.MemberManage],
        }),
      ).toBe('forbidden');
    });

    it('keeps platform and organization requirements separate', () => {
      const owner = orgWith('org', ['OWNER']);
      // Organization permissions do not satisfy a platform requirement...
      expect(
        evaluateOrganizationAccess(aUser(), owner, PLATFORM_ADMIN_ACCESS),
      ).toBe('forbidden');
      // ...and platform requirements are checked against the account only.
      expect(
        evaluateOrganizationAccess(aPlatformAdmin(), null, {
          platformPermissions: ['IDENTITY.USER.READ'],
        }),
      ).toBe('granted');
      expect(
        evaluateOrganizationAccess(aUser(), owner, {
          platformPermissions: ['IDENTITY.USER.READ'],
        }),
      ).toBe('forbidden');
    });
  });

  it('membershipAllows checks every permission', () => {
    const membership = aMembership(['MANAGER']);
    expect(
      membershipAllows(membership, P.InvitationManage, P.AddressManage),
    ).toBe(true);
    expect(
      membershipAllows(membership, P.InvitationManage, P.MemberManage),
    ).toBe(false);
    expect(membershipAllows(null, P.OrganizationRead)).toBe(false);
  });

  it('acceptsChanges only for ACTIVE organizations', () => {
    expect(acceptsChanges(anOrganization({ status: 'ACTIVE' }))).toBe(true);
    expect(acceptsChanges(anOrganization({ status: 'SUSPENDED' }))).toBe(false);
    expect(acceptsChanges(anOrganization({ status: 'CLOSED' }))).toBe(false);
    expect(acceptsChanges(null)).toBe(false);
  });

  describe('ranks from the roles API', () => {
    it('uses the rank values returned by the API', () => {
      expect(rankOf(['OWNER'], roles)).toBe(100);
      expect(rankOf(['DRIVER', 'MANAGER'], roles)).toBe(60);
      expect(rankOf([], roles)).toBe(0);
      expect(rankOf(['SUPERUSER'], roles)).toBe(0);
      // The ranks are data, not constants: other values change the outcome.
      const reranked = roles.map((r) =>
        r.code === 'DRIVER' ? { ...r, rank: 70 } : r,
      );
      expect(rankOf(['DRIVER', 'MANAGER'], reranked)).toBe(70);
    });

    // FreightPlatformBE RolePolicyTests.Roles_can_only_be_granted_below_the_actors_rank
    it.each([
      ['OWNER', 'ADMIN', true],
      ['OWNER', 'MEMBER', true],
      ['OWNER', 'OWNER', false],
      ['ADMIN', 'MANAGER', true],
      ['ADMIN', 'DRIVER', true],
      ['ADMIN', 'ADMIN', false],
      ['ADMIN', 'OWNER', false],
      ['MANAGER', 'DISPATCHER', true],
      ['MANAGER', 'MEMBER', true],
      ['MANAGER', 'MANAGER', false],
      ['MANAGER', 'ADMIN', false],
      ['DISPATCHER', 'DRIVER', true],
      ['DISPATCHER', 'ACCOUNTANT', false],
      ['MEMBER', 'MEMBER', false],
      ['DRIVER', 'MEMBER', false],
    ])('%s may grant %s: %s', (actor, role, allowed) => {
      expect(canGrantRole([actor], role, roles)).toBe(allowed);
    });

    it('never grants OWNER or an unknown role', () => {
      const boosted = roles.map((r) =>
        r.code === 'OWNER' ? { ...r, rank: 1 } : r,
      );
      expect(canGrantRole(['ADMIN'], 'OWNER', boosted)).toBe(false);
      expect(canGrantRole(['OWNER'], 'SUPERUSER', roles)).toBe(false);
    });

    it('lists the grantable roles highest first', () => {
      expect(grantableRoles(['ADMIN'], roles).map((r) => r.code)).toEqual([
        'MANAGER',
        'ACCOUNTANT',
        'DISPATCHER',
        'DRIVER',
        'MEMBER',
      ]);
      expect(grantableRoles(['MANAGER'], roles).map((r) => r.code)).toEqual([
        'ACCOUNTANT',
        'DISPATCHER',
        'DRIVER',
        'MEMBER',
      ]);
      expect(grantableRoles(['MEMBER'], roles)).toEqual([]);
    });

    // FreightPlatformBE RolePolicyTests.Members_can_only_be_managed_by_higher_rank
    it.each([
      [['OWNER'], ['ADMIN'], true],
      [['ADMIN'], ['ADMIN'], false],
      [['ADMIN'], ['OWNER'], false],
      [['ADMIN'], ['MANAGER', 'DRIVER'], true],
      [['MANAGER'], ['DRIVER'], true],
      [['DRIVER', 'MANAGER'], ['ADMIN', 'MEMBER'], false],
      [['MEMBER'], ['DRIVER'], false],
    ])('%j may manage %j: %s', (actor, target, allowed) => {
      expect(
        canManageMember(
          { memberId: 'actor', roles: actor },
          { id: 'target', roles: target },
          roles,
        ),
      ).toBe(allowed);
    });

    it('never lets a member manage themselves, even the owner', () => {
      expect(
        canManageMember(
          { memberId: 'same', roles: ['OWNER'] },
          { id: 'same', roles: ['MEMBER'] },
          roles,
        ),
      ).toBe(false);
    });

    it('revokes an invitation only when every role on it is grantable', () => {
      expect(
        canRevokeInvitation(['MANAGER'], ['DRIVER', 'MEMBER'], roles),
      ).toBe(true);
      expect(canRevokeInvitation(['MANAGER'], ['MANAGER'], roles)).toBe(false);
      expect(canRevokeInvitation(['ADMIN'], ['MANAGER', 'DRIVER'], roles)).toBe(
        true,
      );
    });

    it('transfers ownership only as OWNER, to another active member', () => {
      const owner = aMembership(['OWNER'], 'owner-member');
      const admin = aMembership(['ADMIN'], 'admin-member');
      const active = aMember({ id: 'other', status: 'ACTIVE' });
      expect(canTransferOwnershipTo(owner, active)).toBe(true);
      expect(canTransferOwnershipTo(admin, active)).toBe(false);
      expect(
        canTransferOwnershipTo(owner, aMember({ id: 'owner-member' })),
      ).toBe(false);
      expect(
        canTransferOwnershipTo(
          owner,
          aMember({ id: 'other', status: 'SUSPENDED' }),
        ),
      ).toBe(false);
    });
  });
});

describe('AccessControl.decideFor and IfOrganizationAllowed', () => {
  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({ providers: provideAuthTesting() });
  });

  afterEach(() => TestBed.inject(HttpTestingController).verify());

  it('decides against the viewed organization, not the active one', async () => {
    const active = orgWith('org-a', ['MEMBER']);
    const viewed = orgWith('org-b', ['OWNER']);
    await signIn(aUser());
    const context = TestBed.inject(OrganizationContext);
    await respondWithOrganizations([active, viewed]);
    await context.whenSettled();
    expect(context.activeOrganization()?.id).toBe('org-a');

    const access = TestBed.inject(AccessControl);
    const update: AccessRequirement = {
      organizationPermissions: [P.OrganizationUpdate],
    };
    expect(access.decide(update)).toBe('forbidden'); // active organization A
    expect(access.decideFor(viewed, update)).toBe('granted'); // viewed organization B
    expect(access.decideFor(active, update)).toBe('forbidden');
    expect(access.canFor(null, update)).toBe(false);
    // Deciding never changes the active organization.
    expect(context.activeOrganization()?.id).toBe('org-a');
  });

  it('never loads the organization context for a viewed organization', async () => {
    await signIn(aUser());
    const access = TestBed.inject(AccessControl);
    expect(
      access.decideFor(orgWith('org', ['OWNER']), { organization: true }),
    ).toBe('granted');
    // No GET /api/organizations was sent (afterEach verifies nothing is pending).
    TestBed.inject(HttpTestingController).expectNone('/api/organizations');
  });

  @Component({
    imports: [IfOrganizationAllowed],
    template: `
      <button
        class="edit"
        *fpPermIfOrganizationAllowed="edit; in: organization(); else readOnly"
      >
        Edit
      </button>
      <ng-template #readOnly
        ><span class="read-only">Read only</span></ng-template
      >
    `,
  })
  class HostComponent {
    readonly edit = { organizationPermissions: [P.OrganizationUpdate] };
    readonly organization = signal<Organization | null>(null);
  }

  it('renders for the viewed organization and follows it when it changes', async () => {
    await signIn(aUser());
    const fixture = TestBed.createComponent(HostComponent);
    const el = fixture.nativeElement as HTMLElement;
    const has = (selector: string) => el.querySelector(selector) !== null;
    await fixture.whenStable();
    expect(has('.edit')).toBe(false); // still loading: not granted
    expect(has('.read-only')).toBe(true);

    fixture.componentInstance.organization.set(orgWith('org-b', ['ADMIN']));
    await fixture.whenStable();
    expect(has('.edit')).toBe(true);
    expect(has('.read-only')).toBe(false);

    fixture.componentInstance.organization.set(
      orgWith('org-c', ['DISPATCHER']),
    );
    await fixture.whenStable();
    expect(has('.edit')).toBe(false);
    expect(has('.read-only')).toBe(true);
  });
});
