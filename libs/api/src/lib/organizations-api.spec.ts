import { HttpErrorResponse, HttpHeaders } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import {
  aDocument,
  aMember,
  anAddress,
  anInvitation,
  anOrganization,
  aPage,
  aPlatformAdmin,
  theDefaultOrganizationRoles,
} from '@freight-platform/models/testing';
import { firstValueFrom, Observable } from 'rxjs';
import { toApiError } from './api-error';
import { IdentityUsersApi } from './identity-users-api';
import { OrganizationsApi } from './organizations-api';
import { provideApi } from './provide-api';

const ORG = '0193a8c0-0000-7000-8000-0000000000c1';
const MEMBER = '0193a8c0-0000-7000-8000-0000000000d2';

describe('OrganizationsApi', () => {
  let backend: HttpTestingController;
  let api: OrganizationsApi;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideApi({ baseUrl: 'https://api.example.test/' }),
        provideHttpClientTesting(),
      ],
    });
    backend = TestBed.inject(HttpTestingController);
    api = TestBed.inject(OrganizationsApi);
  });

  // Also proves no method sends anything it was not asked to.
  afterEach(() => backend.verify());

  const base = 'https://api.example.test';
  const orgUrl = `${base}/api/organizations/${ORG}`;

  /** Subscribes, expects exactly one request, answers it and returns what the call emitted. */
  async function call<T>(
    source: Observable<T>,
    expected: {
      method: string;
      url: string;
      body?: unknown;
      params?: Record<string, string>;
    },
    response: object | null,
    status = 200,
  ): Promise<T | undefined> {
    const result = firstValueFrom(source, { defaultValue: undefined });
    const request = backend.expectOne(
      (r) => r.urlWithParams.split('?')[0] === expected.url,
    );
    expect(request.request.method).toBe(expected.method);
    if ('body' in expected) {
      expect(request.request.body).toEqual(expected.body);
    }
    const params: Record<string, string> = {};
    for (const key of request.request.params.keys()) {
      params[key] = request.request.params.get(key) ?? '';
    }
    expect(params).toEqual(expected.params ?? {});
    request.flush(response, { status, statusText: 'OK' });
    return result;
  }

  it('requests nothing until a method result is subscribed', () => {
    api.get(ORG);
    api.update(ORG, { organizationName: 'X', organizationType: 'OTHER' });
    api.removeMember(ORG, MEMBER);
    api.acceptInvitation('secret');
    backend.expectNone(() => true);
  });

  describe('organizations', () => {
    it('creates an organization with exactly the request fields', async () => {
      const created = anOrganization();
      const body = {
        organizationCode: 'ACME',
        organizationName: 'Acme',
        organizationType: 'SHIPPER' as const,
        taxCode: null,
        email: 'ops@acme.test',
        phoneNumber: null,
      };
      await expect(
        call(
          api.create(body),
          { method: 'POST', url: `${base}/api/organizations`, body },
          created,
          201,
        ),
      ).resolves.toEqual(created);
    });

    it('lists my organizations with paging and an optional type filter', async () => {
      const page = aPage([anOrganization()]);
      await expect(
        call(
          api.listMine(),
          {
            method: 'GET',
            url: `${base}/api/organizations`,
            params: { page: '1', pageSize: '100' },
          },
          page,
        ),
      ).resolves.toEqual(page);
      await call(
        api.listMine(2, 20, { type: 'SHIPPER' }),
        {
          method: 'GET',
          url: `${base}/api/organizations`,
          params: { type: 'SHIPPER', page: '2', pageSize: '20' },
        },
        page,
      );
    });

    it('gets an organization with the caller membership', async () => {
      const organization = anOrganization();
      await expect(
        call(api.get(ORG), { method: 'GET', url: orgUrl }, organization),
      ).resolves.toEqual(organization);
    });

    it('updates the profile including the organization type (B4), without the code', async () => {
      const body = {
        organizationName: 'Acme Logistics',
        organizationType: 'WAREHOUSE_OPERATOR' as const,
        taxCode: '0312345678',
        email: null,
        phoneNumber: '+84901234567',
      };
      await call(
        api.update(ORG, body),
        { method: 'PUT', url: orgUrl, body },
        anOrganization(),
      );
    });

    it('lists the roles with rank and permissions', async () => {
      const roles = theDefaultOrganizationRoles();
      await expect(
        call(
          api.listRoles(ORG),
          { method: 'GET', url: `${orgUrl}/roles` },
          roles as unknown as object,
        ),
      ).resolves.toEqual(roles);
    });
  });

  describe('members', () => {
    const memberUrl = `${orgUrl}/members/${MEMBER}`;

    it('lists members with status, role and paging filters, leaving out unset ones', async () => {
      await call(
        api.listMembers(ORG),
        { method: 'GET', url: `${orgUrl}/members` },
        aPage([aMember()]),
      );
      await call(
        api.listMembers(ORG, {
          status: 'REMOVED',
          role: 'DRIVER',
          page: 3,
          pageSize: 50,
        }),
        {
          method: 'GET',
          url: `${orgUrl}/members`,
          params: {
            status: 'REMOVED',
            role: 'DRIVER',
            page: '3',
            pageSize: '50',
          },
        },
        aPage([]),
      );
    });

    it('gets, suspends, reactivates and removes a member', async () => {
      const member = aMember();
      await call(
        api.getMember(ORG, MEMBER),
        { method: 'GET', url: memberUrl },
        member,
      );
      await call(
        api.suspendMember(ORG, MEMBER),
        { method: 'POST', url: `${memberUrl}/suspend`, body: null },
        member,
      );
      await call(
        api.reactivateMember(ORG, MEMBER),
        { method: 'POST', url: `${memberUrl}/reactivate`, body: null },
        member,
      );
      await expect(
        call(
          api.removeMember(ORG, MEMBER),
          { method: 'DELETE', url: memberUrl },
          { ...member, status: 'REMOVED' },
        ),
      ).resolves.toMatchObject({ status: 'REMOVED' });
    });

    it('assigns and removes a role by code', async () => {
      await call(
        api.assignRole(ORG, MEMBER, 'MANAGER'),
        { method: 'PUT', url: `${memberUrl}/roles/MANAGER`, body: null },
        aMember(),
      );
      await call(
        api.removeRole(ORG, MEMBER, 'MANAGER'),
        { method: 'DELETE', url: `${memberUrl}/roles/MANAGER` },
        aMember(),
      );
    });

    it('transfers ownership with the new owner member id in the body', async () => {
      await call(
        api.transferOwnership(ORG, MEMBER),
        {
          method: 'POST',
          url: `${orgUrl}/ownership-transfer`,
          body: { newOwnerMemberId: MEMBER },
        },
        aMember({ roles: ['OWNER'] }),
      );
    });

    it('encodes ids and codes so they cannot add path segments', async () => {
      await call(
        api.assignRole('a/b', '../x', 'R?1'),
        {
          method: 'PUT',
          url: `${base}/api/organizations/a%2Fb/members/..%2Fx/roles/R%3F1`,
        },
        aMember(),
      );
    });
  });

  describe('invitations', () => {
    it('creates an invitation and returns the one-time token to the caller', async () => {
      const created = {
        invitation: anInvitation(),
        token: 'tok-43-chars',
        delivery: 'NOT_SENT',
      };
      const body = { email: 'invitee@example.test', roles: ['DRIVER'] };
      await expect(
        call(
          api.createInvitation(ORG, body),
          { method: 'POST', url: `${orgUrl}/invitations`, body },
          created,
          201,
        ),
      ).resolves.toEqual(created);
    });

    it('lists invitations by status and revokes one', async () => {
      await call(
        api.listInvitations(ORG, { status: 'PENDING', page: 1 }),
        {
          method: 'GET',
          url: `${orgUrl}/invitations`,
          params: { status: 'PENDING', page: '1' },
        },
        aPage([anInvitation()]),
      );
      await call(
        api.revokeInvitation(ORG, 'inv-1'),
        {
          method: 'POST',
          url: `${orgUrl}/invitations/inv-1/revoke`,
          body: null,
        },
        anInvitation({ status: 'REVOKED' }),
      );
    });

    it('accepts and rejects with the token in the body only, never in the URL', async () => {
      const accepted = {
        organizationId: ORG,
        organizationName: 'Acme',
        memberId: MEMBER,
        roles: ['MEMBER'],
      };
      await expect(
        call(
          api.acceptInvitation('secret-token'),
          {
            method: 'POST',
            url: `${base}/api/organization-invitations/accept`,
            body: { token: 'secret-token' },
          },
          accepted,
        ),
      ).resolves.toEqual(accepted);
      await expect(
        call(
          api.rejectInvitation('secret-token'),
          {
            method: 'POST',
            url: `${base}/api/organization-invitations/reject`,
            body: { token: 'secret-token' },
          },
          null,
          204,
        ),
      ).resolves.toBeUndefined();
    });
  });

  describe('addresses and documents', () => {
    const address = anAddress();
    const addressBody = {
      addressType: 'OFFICE' as const,
      addressLine1: '2 Le Loi',
      city: 'Da Nang',
      countryCode: 'VN',
      latitude: null,
      longitude: null,
    };

    it('adds, lists, gets, updates and deletes addresses', async () => {
      await call(
        api.addAddress(ORG, addressBody),
        { method: 'POST', url: `${orgUrl}/addresses`, body: addressBody },
        address,
        201,
      );
      await call(
        api.listAddresses(ORG, { type: 'WAREHOUSE' }),
        {
          method: 'GET',
          url: `${orgUrl}/addresses`,
          params: { type: 'WAREHOUSE' },
        },
        aPage([address]),
      );
      await call(
        api.getAddress(ORG, 'addr-1'),
        { method: 'GET', url: `${orgUrl}/addresses/addr-1` },
        address,
      );
      await call(
        api.updateAddress(ORG, 'addr-1', addressBody),
        { method: 'PUT', url: `${orgUrl}/addresses/addr-1`, body: addressBody },
        address,
      );
      await expect(
        call(
          api.deleteAddress(ORG, 'addr-1'),
          { method: 'DELETE', url: `${orgUrl}/addresses/addr-1` },
          null,
          204,
        ),
      ).resolves.toBeUndefined();
    });

    it('registers, lists, gets and archives document metadata', async () => {
      const document = aDocument();
      const body = {
        documentType: 'OTHER' as const,
        originalFileName: 'a.pdf',
        contentType: 'application/pdf',
        fileSize: 10,
      };
      await call(
        api.registerDocument(ORG, body),
        { method: 'POST', url: `${orgUrl}/documents`, body },
        document,
        201,
      );
      await call(
        api.listDocuments(ORG, {
          type: 'OTHER',
          status: 'PENDING_UPLOAD',
          pageSize: 10,
        }),
        {
          method: 'GET',
          url: `${orgUrl}/documents`,
          params: { type: 'OTHER', status: 'PENDING_UPLOAD', pageSize: '10' },
        },
        aPage([document]),
      );
      await call(
        api.getDocument(ORG, 'doc-1'),
        { method: 'GET', url: `${orgUrl}/documents/doc-1` },
        document,
      );
      await call(
        api.archiveDocument(ORG, 'doc-1'),
        {
          method: 'POST',
          url: `${orgUrl}/documents/doc-1/archive`,
          body: null,
        },
        { ...document, status: 'ARCHIVED' },
      );
    });
  });

  it('fails with the HTTP error, which toApiError reads unchanged', async () => {
    const result = firstValueFrom(
      api.update(ORG, { organizationName: 'X', organizationType: 'OTHER' }),
    );
    backend.expectOne(orgUrl).flush(
      {
        status: 422,
        errorCode: 'Organization.NotActive',
        traceId: '00-abc-01',
      },
      {
        status: 422,
        statusText: 'Unprocessable Entity',
        headers: new HttpHeaders({ 'Retry-After': '5' }),
      },
    );
    const error = await result.catch((e: unknown) => e);
    expect(error).toBeInstanceOf(HttpErrorResponse);
    expect(toApiError(error)).toEqual({
      status: 422,
      errorCode: 'Organization.NotActive',
      retryAfterSeconds: 5,
      traceId: '00-abc-01',
    });
  });
});

describe('IdentityUsersApi', () => {
  let backend: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideApi({ baseUrl: '' }), provideHttpClientTesting()],
    });
    backend = TestBed.inject(HttpTestingController);
  });

  afterEach(() => backend.verify());

  it('gets one user by id (lazily) and returns the UserDto', async () => {
    const api = TestBed.inject(IdentityUsersApi);
    const user = aPlatformAdmin();
    const lookup = api.getUser(user.id);
    backend.expectNone(() => true);

    const result = firstValueFrom(lookup);
    const request = backend.expectOne(`/api/identity/users/${user.id}`);
    expect(request.request.method).toBe('GET');
    request.flush(user);
    await expect(result).resolves.toEqual(user);
  });

  it('encodes the id as a single path segment', () => {
    void firstValueFrom(
      TestBed.inject(IdentityUsersApi).getUser('../auth/me'),
    ).catch(() => undefined);
    backend
      .expectOne('/api/identity/users/..%2Fauth%2Fme')
      .flush(null, { status: 404, statusText: 'Not Found' });
  });
});
