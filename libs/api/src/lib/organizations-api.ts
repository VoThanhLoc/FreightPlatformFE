import { HttpClient, HttpParams } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import {
  AddressRequest,
  AddressType,
  CreatedInvitation,
  CreateInvitationRequest,
  CreateOrganizationRequest,
  DocumentStatus,
  DocumentType,
  InvitationAccepted,
  InvitationStatus,
  MemberListQuery,
  Organization,
  OrganizationAddress,
  OrganizationDocument,
  OrganizationInvitation,
  OrganizationMember,
  OrganizationRole,
  OrganizationType,
  PagedResult,
  RegisterDocumentRequest,
  UpdateOrganizationRequest,
} from '@freight-platform/models';
import { EMPTY, expand, map, Observable, reduce } from 'rxjs';
import { API_CONFIG, apiUrl } from './api-config';

/** Largest page the API accepts (`PageRequest.MaxPageSize`). */
export const MAX_PAGE_SIZE = 100;

/** Paging of the list endpoints (1-based; the API defaults to page 1 of 20). */
export interface PageQuery {
  readonly page?: number;
  readonly pageSize?: number;
}

/**
 * The Organizations endpoints of FreightPlatformBE (`OrganizationsController`,
 * `OrganizationMembersController`, `OrganizationInvitationsController`,
 * `OrganizationAddressesController`, `OrganizationDocumentsController`).
 *
 * Every method returns a cold Observable: nothing is requested until it is
 * subscribed. The API authorizes each call against the caller's membership in
 * the organization of the URL; errors arrive as `HttpErrorResponse` (read them
 * with `toApiError` / `describeApiError`).
 */
@Injectable({ providedIn: 'root' })
export class OrganizationsApi {
  private readonly http = inject(HttpClient);
  private readonly config = inject(API_CONFIG);

  // ---- Organizations -------------------------------------------------------

  /** `POST /api/organizations`: the caller becomes the OWNER. */
  create(request: CreateOrganizationRequest): Observable<Organization> {
    return this.http.post<Organization>(
      this.url('/api/organizations'),
      request,
    );
  }

  /** `GET /api/organizations`: one page of the caller's active memberships (sorted by name). */
  listMine(
    page = 1,
    pageSize = MAX_PAGE_SIZE,
    filter: { readonly type?: OrganizationType } = {},
  ): Observable<PagedResult<Organization>> {
    return this.http.get<PagedResult<Organization>>(
      this.url('/api/organizations'),
      { params: query({ type: filter.type, page, pageSize }) },
    );
  }

  /** Every organization the caller is an active member of, across all pages. */
  listAllMine(): Observable<readonly Organization[]> {
    return this.listMine(1).pipe(
      expand((result) =>
        result.page < result.totalPages
          ? this.listMine(result.page + 1)
          : EMPTY,
      ),
      reduce<PagedResult<Organization>, readonly Organization[]>(
        (all, result) => [...all, ...result.items],
        [],
      ),
    );
  }

  /** `GET /api/organizations/{id}`: the profile with the caller's membership there. */
  get(organizationId: string): Observable<Organization> {
    return this.http.get<Organization>(this.org(organizationId));
  }

  /** `PUT /api/organizations/{id}` (ORGANIZATION.UPDATE). */
  update(
    organizationId: string,
    request: UpdateOrganizationRequest,
  ): Observable<Organization> {
    return this.http.put<Organization>(this.org(organizationId), request);
  }

  /** `GET /api/organizations/{id}/roles`: roles with rank and permissions, highest rank first. */
  listRoles(organizationId: string): Observable<readonly OrganizationRole[]> {
    return this.http.get<readonly OrganizationRole[]>(
      this.org(organizationId, '/roles'),
    );
  }

  // ---- Members -------------------------------------------------------------

  /** `GET /api/organizations/{id}/members` (MEMBER.READ). Sorted by join date. */
  listMembers(
    organizationId: string,
    filter: MemberListQuery = {},
  ): Observable<PagedResult<OrganizationMember>> {
    return this.http.get<PagedResult<OrganizationMember>>(
      this.org(organizationId, '/members'),
      { params: query({ ...filter }) },
    );
  }

  /** `GET /api/organizations/{id}/members/{memberId}` (MEMBER.READ, or one's own membership). */
  getMember(
    organizationId: string,
    memberId: string,
  ): Observable<OrganizationMember> {
    return this.http.get<OrganizationMember>(
      this.member(organizationId, memberId),
    );
  }

  /** `POST …/members/{memberId}/suspend` (MEMBER.MANAGE, outranking the member). */
  suspendMember(
    organizationId: string,
    memberId: string,
  ): Observable<OrganizationMember> {
    return this.http.post<OrganizationMember>(
      this.member(organizationId, memberId, '/suspend'),
      null,
    );
  }

  /** `POST …/members/{memberId}/reactivate` (MEMBER.MANAGE, outranking the member). */
  reactivateMember(
    organizationId: string,
    memberId: string,
  ): Observable<OrganizationMember> {
    return this.http.post<OrganizationMember>(
      this.member(organizationId, memberId, '/reactivate'),
      null,
    );
  }

  /** `DELETE …/members/{memberId}`: the membership is kept with status `REMOVED`. */
  removeMember(
    organizationId: string,
    memberId: string,
  ): Observable<OrganizationMember> {
    return this.http.delete<OrganizationMember>(
      this.member(organizationId, memberId),
    );
  }

  /** `PUT …/members/{memberId}/roles/{roleCode}` (ROLE.ASSIGN; idempotent; never OWNER). */
  assignRole(
    organizationId: string,
    memberId: string,
    roleCode: string,
  ): Observable<OrganizationMember> {
    return this.http.put<OrganizationMember>(
      this.member(organizationId, memberId, `/roles/${segment(roleCode)}`),
      null,
    );
  }

  /** `DELETE …/members/{memberId}/roles/{roleCode}` (ROLE.ASSIGN). */
  removeRole(
    organizationId: string,
    memberId: string,
    roleCode: string,
  ): Observable<OrganizationMember> {
    return this.http.delete<OrganizationMember>(
      this.member(organizationId, memberId, `/roles/${segment(roleCode)}`),
    );
  }

  /** `POST /api/organizations/{id}/ownership-transfer` (OWNER only). Returns the new owner. */
  transferOwnership(
    organizationId: string,
    newOwnerMemberId: string,
  ): Observable<OrganizationMember> {
    return this.http.post<OrganizationMember>(
      this.org(organizationId, '/ownership-transfer'),
      { newOwnerMemberId },
    );
  }

  // ---- Invitations ---------------------------------------------------------

  /**
   * `POST /api/organizations/{id}/invitations` (INVITATION.MANAGE). The result
   * carries the one-time secret `token`: keep it in component memory only.
   */
  createInvitation(
    organizationId: string,
    request: CreateInvitationRequest,
  ): Observable<CreatedInvitation> {
    return this.http.post<CreatedInvitation>(
      this.org(organizationId, '/invitations'),
      request,
    );
  }

  /** `GET /api/organizations/{id}/invitations` (INVITATION.READ), newest first. */
  listInvitations(
    organizationId: string,
    filter: PageQuery & { readonly status?: InvitationStatus } = {},
  ): Observable<PagedResult<OrganizationInvitation>> {
    return this.http.get<PagedResult<OrganizationInvitation>>(
      this.org(organizationId, '/invitations'),
      { params: query({ ...filter }) },
    );
  }

  /** `POST …/invitations/{invitationId}/revoke` (INVITATION.MANAGE, able to grant its roles). */
  revokeInvitation(
    organizationId: string,
    invitationId: string,
  ): Observable<OrganizationInvitation> {
    return this.http.post<OrganizationInvitation>(
      this.org(organizationId, `/invitations/${segment(invitationId)}/revoke`),
      null,
    );
  }

  /*
   * Invitation tokens (decision B2, implemented in M4, not M1): the shareable
   * link carries the token in the URL fragment (`#…`), never the query string,
   * so it is never sent in a request URL. The page reads it, removes it from
   * the address bar at once (history.replaceState), and keeps it in component
   * memory only: never in localStorage, sessionStorage, logs or router state.
   * It reaches the API only in these request bodies.
   */

  /** `POST /api/organization-invitations/accept`: the token travels in the body only. */
  acceptInvitation(token: string): Observable<InvitationAccepted> {
    return this.http.post<InvitationAccepted>(
      this.url('/api/organization-invitations/accept'),
      { token },
    );
  }

  /** `POST /api/organization-invitations/reject` (204). */
  rejectInvitation(token: string): Observable<void> {
    return this.http
      .post(this.url('/api/organization-invitations/reject'), { token })
      .pipe(map(() => undefined));
  }

  // ---- Addresses -----------------------------------------------------------

  /** `POST /api/organizations/{id}/addresses` (ADDRESS.MANAGE). */
  addAddress(
    organizationId: string,
    request: AddressRequest,
  ): Observable<OrganizationAddress> {
    return this.http.post<OrganizationAddress>(
      this.org(organizationId, '/addresses'),
      request,
    );
  }

  /** `GET /api/organizations/{id}/addresses` (ADDRESS.READ). */
  listAddresses(
    organizationId: string,
    filter: PageQuery & { readonly type?: AddressType } = {},
  ): Observable<PagedResult<OrganizationAddress>> {
    return this.http.get<PagedResult<OrganizationAddress>>(
      this.org(organizationId, '/addresses'),
      { params: query({ ...filter }) },
    );
  }

  /** `GET /api/organizations/{id}/addresses/{addressId}` (ADDRESS.READ). */
  getAddress(
    organizationId: string,
    addressId: string,
  ): Observable<OrganizationAddress> {
    return this.http.get<OrganizationAddress>(
      this.org(organizationId, `/addresses/${segment(addressId)}`),
    );
  }

  /** `PUT /api/organizations/{id}/addresses/{addressId}` (ADDRESS.MANAGE). */
  updateAddress(
    organizationId: string,
    addressId: string,
    request: AddressRequest,
  ): Observable<OrganizationAddress> {
    return this.http.put<OrganizationAddress>(
      this.org(organizationId, `/addresses/${segment(addressId)}`),
      request,
    );
  }

  /** `DELETE /api/organizations/{id}/addresses/{addressId}` (ADDRESS.MANAGE; 204). */
  deleteAddress(organizationId: string, addressId: string): Observable<void> {
    return this.http
      .delete(this.org(organizationId, `/addresses/${segment(addressId)}`))
      .pipe(map(() => undefined));
  }

  // ---- Documents (metadata only) -------------------------------------------

  /** `POST /api/organizations/{id}/documents` (DOCUMENT.MANAGE): registers metadata; no upload. */
  registerDocument(
    organizationId: string,
    request: RegisterDocumentRequest,
  ): Observable<OrganizationDocument> {
    return this.http.post<OrganizationDocument>(
      this.org(organizationId, '/documents'),
      request,
    );
  }

  /** `GET /api/organizations/{id}/documents` (DOCUMENT.READ). */
  listDocuments(
    organizationId: string,
    filter: PageQuery & {
      readonly type?: DocumentType;
      readonly status?: DocumentStatus;
    } = {},
  ): Observable<PagedResult<OrganizationDocument>> {
    return this.http.get<PagedResult<OrganizationDocument>>(
      this.org(organizationId, '/documents'),
      { params: query({ ...filter }) },
    );
  }

  /** `GET /api/organizations/{id}/documents/{documentId}` (DOCUMENT.READ). */
  getDocument(
    organizationId: string,
    documentId: string,
  ): Observable<OrganizationDocument> {
    return this.http.get<OrganizationDocument>(
      this.org(organizationId, `/documents/${segment(documentId)}`),
    );
  }

  /** `POST …/documents/{documentId}/archive` (DOCUMENT.MANAGE). */
  archiveDocument(
    organizationId: string,
    documentId: string,
  ): Observable<OrganizationDocument> {
    return this.http.post<OrganizationDocument>(
      this.org(organizationId, `/documents/${segment(documentId)}/archive`),
      null,
    );
  }

  // ---- URLs ----------------------------------------------------------------

  private url(path: string): string {
    return apiUrl(this.config, path);
  }

  private org(organizationId: string, rest = ''): string {
    return this.url(`/api/organizations/${segment(organizationId)}${rest}`);
  }

  private member(organizationId: string, memberId: string, rest = ''): string {
    return this.org(organizationId, `/members/${segment(memberId)}${rest}`);
  }
}

/** One URL path segment; ids and codes can never add path segments. */
function segment(value: string): string {
  return encodeURIComponent(value);
}

/** Query parameters, leaving out the ones that are not set. */
function query(
  values: Readonly<Record<string, string | number | undefined | null>>,
): HttpParams {
  let params = new HttpParams();
  for (const [key, value] of Object.entries(values)) {
    if (value !== undefined && value !== null && value !== '') {
      params = params.set(key, value);
    }
  }
  return params;
}
