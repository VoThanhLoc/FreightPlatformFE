import { HttpErrorResponse } from '@angular/common/http';
import { convertToParamMap } from '@angular/router';
import {
  describeApiError,
  SessionUnavailableError,
} from '@freight-platform/api';
import {
  Organization,
  OrganizationPermissions as P,
} from '@freight-platform/models';
import {
  aMembership,
  anInvitation,
  anOrganization,
  theDefaultOrganizationRoles,
} from '@freight-platform/models/testing';
import {
  defaultRoleAllowed,
  invitationOutcomeUnknown,
  invitationRoleChoices,
  mayManageInvitations,
  mayReadInvitations,
  mayRevokeInvitation,
  parseInvitationFilter,
  toInvitationRequest,
} from './invitation-rules';

const roles = theDefaultOrganizationRoles();
const as = (roleCodes: readonly string[]): Organization =>
  anOrganization({ membership: aMembership(roleCodes) });
/** An organization whose membership holds exactly `permissions`. */
const holding = (
  permissions: readonly string[],
  roleCodes: readonly string[] = ['OWNER'],
): Organization => {
  const organization = as(roleCodes);
  return {
    ...organization,
    membership: { ...organization.membership, permissions: [...permissions] },
  };
};
const codes = (organization: Organization) =>
  invitationRoleChoices(organization, roles).map((role) => role.code);
const FUTURE = '2099-01-01T00:00:00+00:00';
const PAST = '2020-01-01T00:00:00+00:00';

describe('invitation permissions', () => {
  it.each(['OWNER', 'ADMIN', 'MANAGER'])(
    'lets a %s read and manage invitations (the backend matrix)',
    (role) => {
      expect(mayReadInvitations(as([role]))).toBe(true);
      expect(mayManageInvitations(as([role]))).toBe(true);
    },
  );

  it.each(['DISPATCHER', 'ACCOUNTANT', 'DRIVER', 'MEMBER'])(
    'lets a %s do neither',
    (role) => {
      expect(mayReadInvitations(as([role]))).toBe(false);
      expect(mayManageInvitations(as([role]))).toBe(false);
    },
  );

  it('does not take READ for MANAGE, nor MANAGE for READ', () => {
    expect(mayReadInvitations(holding([P.InvitationRead]))).toBe(true);
    expect(mayManageInvitations(holding([P.InvitationRead]))).toBe(false);
    expect(mayReadInvitations(holding([P.InvitationManage]))).toBe(false);
    expect(mayManageInvitations(holding([P.InvitationManage]))).toBe(true);
  });

  it('never decides from role names: an OWNER without the codes may do neither', () => {
    const bare = holding([P.OrganizationRead]);
    expect(mayReadInvitations(bare)).toBe(false);
    expect(mayManageInvitations(bare)).toBe(false);
  });

  it.each(['SUSPENDED', 'CLOSED'] as const)(
    'reads in a %s organization, but manages nothing there',
    (status) => {
      const organization = { ...as(['OWNER']), status };
      expect(mayReadInvitations(organization)).toBe(true);
      expect(mayManageInvitations(organization)).toBe(false);
    },
  );

  it('allows nothing without an organization', () => {
    expect(mayReadInvitations(null)).toBe(false);
    expect(mayManageInvitations(null)).toBe(false);
  });
});

describe('invitationRoleChoices', () => {
  it('offers an OWNER every role below OWNER, never OWNER, highest first', () => {
    expect(codes(as(['OWNER']))).toEqual([
      'ADMIN',
      'MANAGER',
      'ACCOUNTANT',
      'DISPATCHER',
      'DRIVER',
      'MEMBER',
    ]);
  });

  it('offers an ADMIN MANAGER and below', () => {
    expect(codes(as(['ADMIN']))).toEqual([
      'MANAGER',
      'ACCOUNTANT',
      'DISPATCHER',
      'DRIVER',
      'MEMBER',
    ]);
  });

  it('offers a MANAGER the roles ranked below MANAGER', () => {
    expect(codes(as(['MANAGER']))).toEqual([
      'ACCOUNTANT',
      'DISPATCHER',
      'DRIVER',
      'MEMBER',
    ]);
  });

  it('offers nothing to an actor holding only unknown role codes', () => {
    expect(codes(holding([P.InvitationManage], ['SUPERVISOR']))).toEqual([]);
  });

  it('offers nothing without MANAGE, in a suspended organization, or before the roles load', () => {
    expect(codes(holding([P.InvitationRead]))).toEqual([]);
    expect(codes({ ...as(['OWNER']), status: 'SUSPENDED' })).toEqual([]);
    expect(invitationRoleChoices(as(['OWNER']), null)).toEqual([]);
  });

  it('uses the ranks the API returns', () => {
    const reranked = roles.map((role) =>
      role.code === 'MEMBER' ? { ...role, rank: 70 } : role,
    );
    expect(
      invitationRoleChoices(as(['MANAGER']), reranked).map((r) => r.code),
    ).not.toContain('MEMBER');
  });
});

describe('defaultRoleAllowed', () => {
  it('holds when MEMBER (the API default) may be granted', () => {
    expect(
      defaultRoleAllowed(invitationRoleChoices(as(['MANAGER']), roles)),
    ).toBe(true);
    expect(defaultRoleAllowed([])).toBe(false);
  });
});

describe('mayRevokeInvitation', () => {
  const pending = anInvitation({ roles: ['DRIVER'], expiresAt: FUTURE });

  it('lets a manager revoke a pending invitation whose roles they could grant', () => {
    expect(mayRevokeInvitation(as(['MANAGER']), pending, roles)).toBe(true);
  });

  it.each(['ACCEPTED', 'REJECTED', 'REVOKED', 'EXPIRED'] as const)(
    'never offers a %s invitation (final)',
    (status) => {
      expect(
        mayRevokeInvitation(as(['OWNER']), { ...pending, status }, roles),
      ).toBe(false);
    },
  );

  it('never offers a PENDING invitation already past its expiry', () => {
    expect(
      mayRevokeInvitation(
        as(['OWNER']),
        { ...pending, expiresAt: PAST },
        roles,
      ),
    ).toBe(false);
  });

  it('refuses a MANAGER an invitation an ADMIN sent with MANAGER or above', () => {
    expect(
      mayRevokeInvitation(
        as(['MANAGER']),
        { ...pending, roles: ['MANAGER'] },
        roles,
      ),
    ).toBe(false);
    expect(
      mayRevokeInvitation(
        as(['ADMIN']),
        { ...pending, roles: ['MANAGER'] },
        roles,
      ),
    ).toBe(true);
  });

  it('refuses an invitation carrying a role code it does not know', () => {
    expect(
      mayRevokeInvitation(
        as(['OWNER']),
        { ...pending, roles: ['DRIVER', 'SUPERVISOR'] },
        roles,
      ),
    ).toBe(false);
  });

  it('refuses without MANAGE (READ is not enough), when not ACTIVE, or before the roles load', () => {
    expect(
      mayRevokeInvitation(holding([P.InvitationRead]), pending, roles),
    ).toBe(false);
    expect(
      mayRevokeInvitation(
        { ...as(['OWNER']), status: 'CLOSED' },
        pending,
        roles,
      ),
    ).toBe(false);
    expect(mayRevokeInvitation(as(['OWNER']), pending, null)).toBe(false);
  });
});

describe('parseInvitationFilter', () => {
  const parse = (params: Record<string, string>) =>
    parseInvitationFilter(convertToParamMap(params));

  it('reads the status in any case, padded, as the API does', () => {
    expect(parse({ status: ' pending ' })).toEqual({
      page: 1,
      status: 'PENDING',
    });
    expect(parse({ status: 'revoked', page: '3' })).toEqual({
      page: 3,
      status: 'REVOKED',
    });
  });

  it('falls back to the defaults for anything the API would refuse', () => {
    expect(parse({ status: 'OPEN', page: '0' })).toEqual({
      page: 1,
      status: null,
    });
    expect(parse({ page: '1.5' })).toEqual({ page: 1, status: null });
    expect(parse({ page: '100001' })).toEqual({ page: 1, status: null });
  });
});

describe('toInvitationRequest', () => {
  it('sends a normalized e-mail, no phone, and leaves roles to the API default', () => {
    expect(toInvitationRequest('EMAIL', '  Ann@Example.TEST ', [])).toEqual({
      email: 'ann@example.test',
      phoneNumber: null,
    });
  });

  it('sends a normalized phone number and no e-mail', () => {
    expect(toInvitationRequest('PHONE', '0084 (90) 123-45.67', [])).toEqual({
      email: null,
      phoneNumber: '+84901234567',
    });
  });

  it('never sends both contacts, whatever was typed', () => {
    for (const request of [
      toInvitationRequest('EMAIL', 'a@b.vn', ['DRIVER']),
      toInvitationRequest('PHONE', '+84901234567', ['DRIVER']),
    ]) {
      const contacts = [request?.email, request?.phoneNumber].filter(Boolean);
      expect(contacts).toHaveLength(1);
    }
  });

  it('sends the chosen roles as given', () => {
    expect(
      toInvitationRequest('EMAIL', 'a@b.vn', ['MANAGER', 'DRIVER'])?.roles,
    ).toEqual(['MANAGER', 'DRIVER']);
  });

  it.each([
    ['EMAIL', ''],
    ['EMAIL', 'not-an-email'],
    ['EMAIL', 'a@localhost'],
    ['PHONE', '0901234567'],
    ['PHONE', '+0901234567'],
    ['PHONE', ''],
  ] as const)('refuses %s %j (nothing to send)', (type, value) => {
    expect(toInvitationRequest(type, value, [])).toBeNull();
  });
});

describe('invitationOutcomeUnknown', () => {
  const failed = (status: number, url = '/api/organizations/o/invitations') =>
    describeApiError(new HttpErrorResponse({ status, url }));

  it('is unknown after a network failure or a 5xx on the create itself', () => {
    expect(invitationOutcomeUnknown(failed(0))).toBe(true);
    expect(invitationOutcomeUnknown(failed(503))).toBe(true);
    expect(invitationOutcomeUnknown(failed(500))).toBe(true);
  });

  it('is definite after any 4xx', () => {
    for (const status of [400, 403, 404, 409, 422, 429]) {
      expect(invitationOutcomeUnknown(failed(status))).toBe(false);
    }
  });

  it('is definite when the request was never sent, or the token renewal failed', () => {
    expect(
      invitationOutcomeUnknown(describeApiError(new SessionUnavailableError())),
    ).toBe(false);
    expect(
      invitationOutcomeUnknown(failed(503, '/api/auth/refresh-token')),
    ).toBe(false);
  });
});
