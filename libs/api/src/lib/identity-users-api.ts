import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { UserAccount } from '@freight-platform/models';
import { Observable } from 'rxjs';
import { API_CONFIG, apiUrl } from './api-config';

/**
 * Administrative account access (FreightPlatformBE `IdentityUsersController`).
 * Every call requires the platform-level `IDENTITY.USER.READ` permission,
 * checked by the API against the database on each request.
 */
@Injectable({ providedIn: 'root' })
export class IdentityUsersApi {
  private readonly http = inject(HttpClient);
  private readonly config = inject(API_CONFIG);

  /** `GET /api/identity/users/{userId}`: 404 `User.NotFound` for an unknown id. */
  getUser(userId: string): Observable<UserAccount> {
    return this.http.get<UserAccount>(
      apiUrl(this.config, `/api/identity/users/${encodeURIComponent(userId)}`),
    );
  }
}
