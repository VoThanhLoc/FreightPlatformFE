import { computed, DOCUMENT, inject, Injectable, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { OrganizationsApi } from '@freight-platform/api';
import { Organization, UserAccount } from '@freight-platform/models';
import {
  BehaviorSubject,
  catchError,
  distinctUntilChanged,
  filter,
  firstValueFrom,
  map,
  of,
  switchMap,
} from 'rxjs';
import { AUTH_CONFIG } from './auth-config';
import { AuthSession } from './auth-session';

export type OrganizationContextStatus = 'idle' | 'loading' | 'ready' | 'error';

interface StoredSelection {
  readonly userId: string;
  readonly organizationId: string;
}

/**
 * The signed-in user's organizations and the one they are currently acting for.
 *
 * The backend has no server-side "active organization": every organization
 * endpoint takes the organization id in the URL and authorizes it against the
 * caller's membership there. Switching is therefore a client-side choice among
 * the memberships returned by `GET /api/organizations`; it needs no new token.
 *
 * The choice is remembered per user in `localStorage` (an organization id, not
 * a secret) and re-validated against the memberships on every load.
 */
@Injectable({ providedIn: 'root' })
export class OrganizationContext {
  private readonly api = inject(OrganizationsApi);
  private readonly session = inject(AuthSession);
  private readonly window = inject(DOCUMENT).defaultView;
  private readonly storageKey = `${inject(AUTH_CONFIG).storageKey}.activeOrganization`;

  private readonly statusSubject =
    new BehaviorSubject<OrganizationContextStatus>('idle');
  private readonly statusSignal = signal<OrganizationContextStatus>('idle');
  private readonly organizationsSignal = signal<readonly Organization[]>([]);
  private readonly activeId = signal<string | null>(null);
  private readonly reloads = new BehaviorSubject<void>(undefined);

  readonly status = this.statusSignal.asReadonly();
  /** Organizations the user is an active member of, with their membership there. */
  readonly organizations = this.organizationsSignal.asReadonly();
  /** The organization the user acts for; `null` when they belong to none. */
  readonly activeOrganization = computed(
    () =>
      this.organizationsSignal().find((o) => o.id === this.activeId()) ?? null,
  );

  constructor() {
    this.reloads
      .pipe(
        switchMap(() =>
          this.session.userChanges.pipe(
            map((user) => user?.id ?? null),
            distinctUntilChanged(),
          ),
        ),
        switchMap((userId) => {
          if (!userId) {
            return of({ userId, organizations: [], failed: false });
          }
          // Never show the previous user's organizations while the new ones load.
          this.organizationsSignal.set([]);
          this.activeId.set(null);
          this.setStatus('loading');
          return this.api.listAllMine().pipe(
            map((organizations) => ({ userId, organizations, failed: false })),
            catchError(() => of({ userId, organizations: [], failed: true })),
          );
        }),
        takeUntilDestroyed(),
      )
      .subscribe(({ userId, organizations, failed }) => {
        this.organizationsSignal.set(organizations);
        this.activeId.set(
          userId ? this.initialSelection(userId, organizations) : null,
        );
        this.setStatus(!userId ? 'idle' : failed ? 'error' : 'ready');
      });
  }

  /** Makes `organizationId` the active organization, if the user is a member. */
  select(organizationId: string): boolean {
    const user = this.session.user();
    if (
      !user ||
      !this.organizationsSignal().some((o) => o.id === organizationId)
    ) {
      return false;
    }
    this.activeId.set(organizationId);
    this.remember(user, organizationId);
    return true;
  }

  /** Loads the memberships again, e.g. after the user created or joined one. */
  reload(): void {
    this.reloads.next();
  }

  /** Resolves once the memberships of the signed-in user are loaded (or failed). */
  whenSettled(): Promise<OrganizationContextStatus> {
    return firstValueFrom(
      this.statusSubject.pipe(
        filter(
          (status) =>
            status !== 'loading' &&
            (status !== 'idle' || !this.session.isAuthenticated()),
        ),
      ),
    );
  }

  private initialSelection(
    userId: string,
    organizations: readonly Organization[],
  ): string | null {
    const stored = this.readStored();
    if (
      stored?.userId === userId &&
      organizations.some((o) => o.id === stored.organizationId)
    ) {
      return stored.organizationId;
    }
    return organizations[0]?.id ?? null;
  }

  private setStatus(status: OrganizationContextStatus): void {
    this.statusSignal.set(status);
    this.statusSubject.next(status);
  }

  private remember(user: UserAccount, organizationId: string): void {
    const selection: StoredSelection = { userId: user.id, organizationId };
    try {
      this.window?.localStorage.setItem(
        this.storageKey,
        JSON.stringify(selection),
      );
    } catch {
      // Storage unavailable: the choice lasts for this page only.
    }
  }

  private readStored(): StoredSelection | null {
    try {
      const raw = this.window?.localStorage.getItem(this.storageKey);
      const value: unknown = raw ? JSON.parse(raw) : null;
      return isStoredSelection(value) ? value : null;
    } catch {
      return null;
    }
  }
}

function isStoredSelection(value: unknown): value is StoredSelection {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as StoredSelection).userId === 'string' &&
    typeof (value as StoredSelection).organizationId === 'string'
  );
}
