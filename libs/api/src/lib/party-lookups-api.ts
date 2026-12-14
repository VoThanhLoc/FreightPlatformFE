import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import {
  OrganizationDirectoryQuery,
  OrganizationLookup,
  PagedResult,
  UserLookup,
  UserLookupQuery,
} from '@freight-platform/models';
import { Observable } from 'rxjs';
import { API_CONFIG, apiUrl } from './api-config';
import { strictQuery } from './http-params';

/**
 * The party lookups of FreightPlatformBE (`UserLookupController`,
 * `OrganizationDirectoryController`; docs/api/lookups.md): choosing the
 * operator of a vehicle's operating agreement by an e-mail address, a phone
 * number or an organization's code or name, never by an id.
 *
 * Both are scoped to the vehicle (`vehicleId`, always sent): the API allows
 * them to whoever may create operating agreements for it (404
 * `Vehicle.NotFound`, 403 `Vehicle.Forbidden`, 422 `Vehicle.PartyNotActive`
 * otherwise). They share a rate limit of 30 requests a minute per user (429),
 * so nothing here searches as the user types. Cold Observables, never
 * retried; errors are the `HttpErrorResponse` as is.
 */
@Injectable({ providedIn: 'root' })
export class PartyLookupsApi {
  private readonly http = inject(HttpClient);
  private readonly config = inject(API_CONFIG);

  /**
   * `GET /api/identity/user-lookup?vehicleId=&email=|phoneNumber=`: one
   * active user by an exact identifier; 404 `User.NotFound` for an unknown
   * or suspended account alike, 400 `User.LookupIdentifierInvalid` for an
   * identifier that is not valid. Every reserved character is encoded, so
   * the `+` of an E.164 number reaches the API as `%2B`.
   */
  lookupUser(lookup: UserLookupQuery): Observable<UserLookup> {
    return this.http.get<UserLookup>(
      apiUrl(this.config, '/api/identity/user-lookup'),
      {
        params: strictQuery({
          vehicleId: lookup.vehicleId,
          email: lookup.email,
          phoneNumber: lookup.phoneNumber,
        }),
      },
    );
  }

  /**
   * `GET /api/organization-directory?vehicleId=&search=&type=&page=&pageSize=`:
   * active organizations whose code starts with, or whose name contains, the
   * search text (2–100 characters), by name then id; at most 20 a page.
   */
  searchOrganizations(
    search: OrganizationDirectoryQuery,
  ): Observable<PagedResult<OrganizationLookup>> {
    return this.http.get<PagedResult<OrganizationLookup>>(
      apiUrl(this.config, '/api/organization-directory'),
      {
        params: strictQuery({
          vehicleId: search.vehicleId,
          search: search.search,
          type: search.type,
          page: search.page,
          pageSize: search.pageSize,
        }),
      },
    );
  }
}
