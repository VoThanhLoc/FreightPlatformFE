import {
  Organization,
  OrganizationPermissions,
} from '@freight-platform/models';
import {
  aMember,
  aMembership,
  anOrganization,
  theDefaultOrganizationRoles,
} from '@freight-platform/models/testing';
import { availableMemberActions, mayManageMembers } from './member-actions';

const ME = '0193a8c0-0000-7000-8000-0000000000d1';
const roles = theDefaultOrganizationRoles();
const as = (roleCodes: readonly string[]): Organization =>
  anOrganization({ membership: aMembership(roleCodes, ME) });
const target = (roleCodes: readonly string[], status = 'ACTIVE' as const) =>
  aMember({ roles: [...roleCodes], status });

describe('availableMemberActions', () => {
  it.each(['ADMIN', 'MANAGER', 'DISPATCHER', 'ACCOUNTANT', 'DRIVER', 'MEMBER'])(
    'lets an OWNER change a %s',
    (role) => {
      expect(
        availableMemberActions(as(['OWNER']), target([role]), roles),
      ).toEqual(['suspend', 'remove']);
    },
  );

  it.each(['MANAGER', 'DISPATCHER', 'ACCOUNTANT', 'DRIVER', 'MEMBER'])(
    'lets an ADMIN change a %s',
    (role) => {
      expect(
        availableMemberActions(as(['ADMIN']), target([role]), roles),
      ).toEqual(['suspend', 'remove']);
    },
  );

  it.each([['OWNER'], ['ADMIN'], ['ADMIN', 'DRIVER'], ['DRIVER', 'OWNER']])(
    'never lets an ADMIN change a member holding %j (highest rank counts)',
    (...held) => {
      expect(
        availableMemberActions(as(['ADMIN']), target(held), roles),
      ).toEqual([]);
    },
  );

  it('never offers the OWNER, even to another OWNER', () => {
    expect(
      availableMemberActions(as(['OWNER']), target(['OWNER']), roles),
    ).toEqual([]);
  });

  it('never offers one’s own membership, whatever the id’s case', () => {
    const organization = as(['OWNER']);
    expect(
      availableMemberActions(
        organization,
        aMember({ id: ME, roles: ['DRIVER'] }),
        roles,
      ),
    ).toEqual([]);
    expect(
      availableMemberActions(
        organization,
        aMember({ id: ME.toUpperCase(), roles: ['DRIVER'] }),
        roles,
      ),
    ).toEqual([]);
  });

  it.each(['MANAGER', 'DISPATCHER', 'ACCOUNTANT', 'DRIVER', 'MEMBER'])(
    'offers nothing to a %s (no MEMBER.MANAGE)',
    (role) => {
      expect(
        availableMemberActions(as([role]), target(['MEMBER']), roles),
      ).toEqual([]);
    },
  );

  it('decides from the permissions sent, not from role names', () => {
    const ownerWithoutManage = anOrganization({
      membership: { memberId: ME, roles: ['OWNER'], permissions: [] },
    });
    expect(
      availableMemberActions(ownerWithoutManage, target(['DRIVER']), roles),
    ).toEqual([]);
  });

  it('grants no rank for unknown role codes', () => {
    // MEMBER.MANAGE, but a role the organization does not have: rank 0.
    const unknown = anOrganization({
      membership: {
        memberId: ME,
        roles: ['SUPERUSER'],
        permissions: [OrganizationPermissions.MemberManage],
      },
    });
    expect(availableMemberActions(unknown, target(['DRIVER']), roles)).toEqual(
      [],
    );
    // A member with only unknown codes ranks 0 too, below an ADMIN.
    expect(
      availableMemberActions(as(['ADMIN']), target(['FERRY_CAPTAIN']), roles),
    ).toEqual(['suspend', 'remove']);
  });

  it.each(['SUSPENDED', 'CLOSED'] as const)(
    'offers nothing in a %s organization',
    (status) => {
      const organization = { ...as(['OWNER']), status };
      expect(
        availableMemberActions(organization, target(['DRIVER']), roles),
      ).toEqual([]);
      expect(mayManageMembers(organization)).toBe(false);
    },
  );

  it('offers what each member status allows', () => {
    const owner = as(['OWNER']);
    expect(
      availableMemberActions(owner, target(['DRIVER'], 'ACTIVE'), roles),
    ).toEqual(['suspend', 'remove']);
    expect(
      availableMemberActions(
        owner,
        aMember({ roles: ['DRIVER'], status: 'SUSPENDED' }),
        roles,
      ),
    ).toEqual(['reactivate', 'remove']);
    expect(
      availableMemberActions(
        owner,
        aMember({ roles: ['DRIVER'], status: 'REMOVED' }),
        roles,
      ),
    ).toEqual([]);
  });

  it('offers nothing before the roles (ranks), the organization or the member are known', () => {
    expect(
      availableMemberActions(as(['OWNER']), target(['DRIVER']), null),
    ).toEqual([]);
    expect(availableMemberActions(null, target(['DRIVER']), roles)).toEqual([]);
    expect(availableMemberActions(as(['OWNER']), null, roles)).toEqual([]);
  });

  it('says when status changes are possible at all', () => {
    expect(mayManageMembers(as(['OWNER']))).toBe(true);
    expect(mayManageMembers(as(['ADMIN']))).toBe(true);
    expect(mayManageMembers(as(['MANAGER']))).toBe(false);
    expect(mayManageMembers(null)).toBe(false);
  });
});
