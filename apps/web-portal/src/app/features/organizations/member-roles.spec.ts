import {
  Organization,
  OrganizationMemberStatus,
  OrganizationPermissions,
} from '@freight-platform/models';
import {
  aMember,
  aMembership,
  anOrganization,
  theDefaultOrganizationRoles,
} from '@freight-platform/models/testing';
import { availableRoleChanges, mayAssignRoles } from './member-roles';

const ME = '0193a8c0-0000-7000-8000-0000000000d1';
const roles = theDefaultOrganizationRoles();
const as = (roleCodes: readonly string[]): Organization =>
  anOrganization({ membership: aMembership(roleCodes, ME) });
const target = (
  roleCodes: readonly string[],
  status: OrganizationMemberStatus = 'ACTIVE',
) => aMember({ roles: [...roleCodes], status });
const assignable = (
  organization: Organization,
  member: ReturnType<typeof target>,
) =>
  availableRoleChanges(organization, member, roles).assignable.map(
    (role) => role.code,
  );
const removable = (
  organization: Organization,
  member: ReturnType<typeof target>,
) => availableRoleChanges(organization, member, roles).removable;

describe('availableRoleChanges', () => {
  describe('assignment', () => {
    it('lets an OWNER assign every role below OWNER that the member lacks, in the API’s order', () => {
      expect(assignable(as(['OWNER']), target(['DRIVER']))).toEqual([
        'ADMIN',
        'MANAGER',
        'ACCOUNTANT',
        'DISPATCHER',
        'MEMBER',
      ]);
    });

    it('lets an ADMIN assign MANAGER and below only (never ADMIN)', () => {
      expect(assignable(as(['ADMIN']), target(['MEMBER']))).toEqual([
        'MANAGER',
        'ACCOUNTANT',
        'DISPATCHER',
        'DRIVER',
      ]);
    });

    it('never offers OWNER, even to an OWNER', () => {
      for (const actor of [['OWNER'], ['ADMIN'], ['OWNER', 'ADMIN']]) {
        expect(assignable(as(actor), target(['DRIVER']))).not.toContain(
          'OWNER',
        );
      }
    });

    it('does not offer a role the member already holds (a no-op)', () => {
      const offered = assignable(as(['OWNER']), target(['MANAGER', 'DRIVER']));
      expect(offered).not.toContain('MANAGER');
      expect(offered).not.toContain('DRIVER');
      expect(offered).toContain('MEMBER');
    });

    it('offers MEMBER and MANAGER to an OWNER for a DRIVER', () => {
      const offered = assignable(as(['OWNER']), target(['DRIVER']));
      expect(offered).toContain('MEMBER');
      expect(offered).toContain('MANAGER');
    });
  });

  describe('removal', () => {
    it('offers each removable role while the member holds more than one', () => {
      expect(removable(as(['OWNER']), target(['MANAGER', 'DRIVER']))).toEqual([
        'MANAGER',
        'DRIVER',
      ]);
    });

    it('never offers the last role', () => {
      expect(removable(as(['OWNER']), target(['DRIVER']))).toEqual([]);
      expect(
        availableRoleChanges(as(['OWNER']), target(['DRIVER']), roles).allowed,
      ).toBe(true); // Changes are possible: the page explains why not this one.
    });

    it('lets an ADMIN remove either role of a MANAGER who is also a MEMBER', () => {
      expect(removable(as(['ADMIN']), target(['MANAGER', 'MEMBER']))).toEqual([
        'MANAGER',
        'MEMBER',
      ]);
    });

    it('never offers an unknown role code for removal', () => {
      expect(
        removable(as(['OWNER']), target(['DRIVER', 'SUPERVISOR'])),
      ).toEqual(['DRIVER']);
    });
  });

  describe('who may be changed', () => {
    it.each([['OWNER'], ['ADMIN'], ['ADMIN', 'DRIVER'], ['DRIVER', 'OWNER']])(
      'offers an ADMIN nothing on a member holding %j (highest rank counts)',
      (...held) => {
        expect(
          availableRoleChanges(as(['ADMIN']), target(held), roles),
        ).toEqual({ allowed: false, assignable: [], removable: [] });
      },
    );

    it('never offers the OWNER, even to another OWNER', () => {
      expect(
        availableRoleChanges(as(['OWNER']), target(['OWNER', 'ADMIN']), roles)
          .allowed,
      ).toBe(false);
    });

    it('never offers one’s own membership, whatever the id’s case', () => {
      for (const id of [ME, ME.toUpperCase()]) {
        expect(
          availableRoleChanges(
            as(['OWNER']),
            aMember({ id, roles: ['DRIVER', 'MEMBER'] }),
            roles,
          ).allowed,
        ).toBe(false);
      }
    });

    it('lets roles of a SUSPENDED member be changed, as the API does', () => {
      const changes = availableRoleChanges(
        as(['OWNER']),
        target(['MANAGER', 'DRIVER'], 'SUSPENDED'),
        roles,
      );
      expect(changes.allowed).toBe(true);
      expect(changes.removable).toEqual(['MANAGER', 'DRIVER']);
      expect(changes.assignable.map((role) => role.code)).toContain('MEMBER');
    });

    it('offers nothing on a REMOVED member (the API answers 404)', () => {
      expect(
        availableRoleChanges(
          as(['OWNER']),
          target(['MANAGER', 'DRIVER'], 'REMOVED'),
          roles,
        ).allowed,
      ).toBe(false);
    });

    it('offers nothing without ROLE.ASSIGN, whatever the role names say', () => {
      const organization = as(['OWNER']);
      const withoutAssign: Organization = {
        ...organization,
        membership: {
          ...organization.membership,
          permissions: organization.membership.permissions.filter(
            (p) => p !== OrganizationPermissions.RoleAssign,
          ),
        },
      };
      expect(
        availableRoleChanges(withoutAssign, target(['DRIVER']), roles).allowed,
      ).toBe(false);
    });

    it('lets ROLE.ASSIGN alone (no MEMBER.MANAGE) change roles', () => {
      const organization = as(['OWNER']);
      const assignOnly: Organization = {
        ...organization,
        membership: {
          ...organization.membership,
          permissions: [OrganizationPermissions.RoleAssign],
        },
      };
      expect(
        availableRoleChanges(assignOnly, target(['DRIVER']), roles).allowed,
      ).toBe(true);
    });

    it.each(['MANAGER', 'DISPATCHER', 'DRIVER', 'MEMBER'])(
      'offers a %s nothing (no ROLE.ASSIGN)',
      (role) => {
        expect(
          availableRoleChanges(as([role]), target(['MEMBER']), roles).allowed,
        ).toBe(false);
      },
    );

    it('grants nothing to an actor holding only unknown role codes', () => {
      const organization: Organization = anOrganization({
        membership: {
          memberId: ME,
          roles: ['SUPERVISOR'],
          permissions: [OrganizationPermissions.RoleAssign],
        },
      });
      expect(
        availableRoleChanges(organization, target(['MEMBER']), roles),
      ).toEqual({ allowed: false, assignable: [], removable: [] });
    });

    it.each(['SUSPENDED', 'CLOSED'] as const)(
      'offers nothing in a %s organization',
      (status) => {
        expect(
          availableRoleChanges(
            { ...as(['OWNER']), status },
            target(['DRIVER']),
            roles,
          ).allowed,
        ).toBe(false);
      },
    );

    it('offers nothing while the roles are not loaded, or nothing is shown', () => {
      expect(
        availableRoleChanges(as(['OWNER']), target(['DRIVER']), null).allowed,
      ).toBe(false);
      expect(
        availableRoleChanges(null, target(['DRIVER']), roles).allowed,
      ).toBe(false);
      expect(availableRoleChanges(as(['OWNER']), null, roles).allowed).toBe(
        false,
      );
    });

    it('uses the ranks the API returns, not numbers of its own', () => {
      // Should the API rank DRIVER above ADMIN, an ADMIN could not change one.
      const reranked = roles.map((role) =>
        role.code === 'DRIVER' ? { ...role, rank: 90 } : role,
      );
      expect(
        availableRoleChanges(as(['ADMIN']), target(['DRIVER']), reranked)
          .allowed,
      ).toBe(false);
    });
  });
});

describe('mayAssignRoles', () => {
  it('holds for ROLE.ASSIGN in an ACTIVE organization only', () => {
    expect(mayAssignRoles(as(['OWNER']))).toBe(true);
    expect(mayAssignRoles(as(['ADMIN']))).toBe(true);
    expect(mayAssignRoles(as(['MANAGER']))).toBe(false);
    expect(mayAssignRoles({ ...as(['OWNER']), status: 'SUSPENDED' })).toBe(
      false,
    );
    expect(mayAssignRoles(null)).toBe(false);
  });
});
