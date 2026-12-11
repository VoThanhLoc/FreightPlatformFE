import {
  computed,
  DestroyRef,
  DOCUMENT,
  inject,
  Injectable,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import {
  ApiAuthHandler,
  AuthApi,
  SessionUnavailableError,
  toApiError,
} from '@freight-platform/api';
import {
  AuthErrorCodes,
  AuthTokens,
  UserAccount,
} from '@freight-platform/models';
import { safeReturnUrl } from '@freight-platform/utils';
import {
  BehaviorSubject,
  catchError,
  defer,
  finalize,
  firstValueFrom,
  Observable,
  of,
  shareReplay,
  throwError,
  timeout,
} from 'rxjs';
import { accessTokenLifetimeMs } from './access-token-lifetime';
import { AUTH_CLOCK, AUTH_CONFIG, AUTH_TIMING } from './auth-config';
import { AuthLock } from './auth-lock';
import {
  SessionEvent,
  SessionEvents,
  SessionEventType,
} from './session-events';
import { SessionHint } from './session-hint';
import { SessionSequence } from './session-sequence';

/** Renew the access token this long before it expires. */
export const ACCESS_TOKEN_RENEWAL_MARGIN_MS = 30_000;

/** A refresh answered 409 is sent at most this many times in a row. */
export const MAX_REFRESH_ATTEMPTS = 3;

/**
 * A refresh whose answer was overtaken by a session change in another tab
 * (announced while it was under way) is sent again, at most until it has been
 * sent this many times.
 */
export const MAX_REFRESH_ROUNDS = 3;

/**
 * - `restoring`: checking at startup whether the browser has a session.
 * - `authenticated`: a user is signed in.
 * - `anonymous`: no session (never signed in, signed out, or it ended).
 * - `unavailable`: unknown, because the API could not be asked (network,
 *   5xx, 429 or a deployment error). Not a sign-out: the session may still
 *   exist and is found again once the API answers.
 */
export type SessionStatus =
  'restoring' | 'authenticated' | 'anonymous' | 'unavailable';

export type LoginFailure =
  /** Wrong identifier or password, or the account is temporarily locked. */
  | 'invalid-credentials'
  /** Correct password, but an administrator suspended the account. */
  | 'account-suspended'
  /** Too many attempts from this client (HTTP 429). */
  | 'rate-limited'
  /** The request was rejected as invalid (HTTP 400). */
  | 'invalid-request'
  /** The API could not be reached or failed. */
  | 'unavailable';

export type LoginResult =
  | { readonly ok: true; readonly user: UserAccount }
  | {
      readonly ok: false;
      readonly failure: LoginFailure;
      readonly retryAfterSeconds: number | null;
    };

/** Login route `reason`: the session ended on its own. */
export const SESSION_EXPIRED_REASON = 'session-expired';
/** Login route `reason`: whether a session exists could not be checked. */
export const SESSION_UNAVAILABLE_REASON = 'unavailable';
/** Login route `reason`: the API did not confirm the sign-out. */
export const SIGN_OUT_INCOMPLETE_REASON = 'sign-out-incomplete';
/** Login route `reason`: another tab or window signed out. */
export const SIGNED_OUT_ELSEWHERE_REASON = 'signed-out';

interface SessionTokens {
  readonly accessToken: string;
  /** Local epoch ms after which the access token must not be used. */
  readonly accessTokenExpiresAt: number;
}

/**
 * `seq`: the change's number in the origin-wide order (`SessionSequence`),
 * allocated under the auth lock; `null` without storage.
 */
type RefreshOutcome =
  | {
      readonly kind: 'renewed';
      readonly tokens: AuthTokens;
      readonly seq: number | null;
    }
  /** 401: the browser holds no valid session (the API deleted the cookie). */
  | { readonly kind: 'ended'; readonly seq: number | null }
  /** 409 on every attempt: the cookie stays stale; the session cannot continue here. */
  | { readonly kind: 'conflict'; readonly seq: number | null }
  /** 429, network, timeout, 5xx or a browser-mode configuration error. */
  | { readonly kind: 'failed'; readonly error: unknown };

/**
 * The signed-in session of this browser tab: sign-in, sign-out, the current
 * user, and access-token handling for the HTTP layer.
 *
 * The API runs in browser mode: the refresh token lives only in an HttpOnly
 * cookie that Portal and Admin share (same origin). This class never sees it.
 * The access token is held in private memory only and is never logged,
 * stored, exposed through signals or sent to other tabs.
 *
 * Login, refresh-token and logout run under one origin-wide lock (Web Locks),
 * so tabs never rotate the shared cookie at the same time; refreshes are also
 * single-flight within the tab.
 *
 * Tabs tell each other about session changes through `SessionEvents`
 * (notification only, never a token or proof of anything): a confirmed
 * sign-out or ended session clears the other tabs at once, without requests;
 * a sign-in makes them re-check the session with the API through the cookie.
 * Changes are numbered in one origin-wide order under the auth lock
 * (`SessionSequence`); an event not newer than the tab's latest known change
 * is ignored.
 */
@Injectable({ providedIn: 'root' })
export class AuthSession implements ApiAuthHandler {
  private readonly api = inject(AuthApi);
  private readonly router = inject(Router);
  private readonly config = inject(AUTH_CONFIG);
  private readonly now = inject(AUTH_CLOCK);
  private readonly timing = inject(AUTH_TIMING);
  private readonly lock = inject(AuthLock);
  private readonly hint = inject(SessionHint);
  private readonly events = inject(SessionEvents);
  private readonly sequence = inject(SessionSequence);
  private readonly document = inject(DOCUMENT);
  private readonly window = this.document.defaultView;

  private tokens: SessionTokens | null = null;
  private refreshInFlight: Observable<string | null> | null = null;
  /** No refresh before this local time (after a transient failure). */
  private cooldownUntil = 0;
  /** Bumped whenever local session state is cleared: late refresh results are then dropped. */
  private epoch = 0;
  /** Bumped whenever the signed-in user id changes (see `sessionGeneration`). */
  private generation = 0;
  /**
   * Number of the latest session change this tab knows (`SessionSequence`):
   * a sign-in, refresh or sign-out here, or an accepted event from another
   * tab. Events not above it are stale. Starts at the stored number: events
   * from before this tab started cannot describe a newer session than the one
   * it finds at startup.
   */
  private lastSequence = this.sequence.current();
  /** Another tab announced a sign-in or user change that is not checked yet. */
  private remoteChangePending = false;
  /** That check waits until this tab is visible (saves refresh requests). */
  private recheckWhenVisible = false;
  private readonly statusSignal = signal<SessionStatus>('anonymous');
  private readonly userSubject = new BehaviorSubject<UserAccount | null>(null);
  private readonly userSignal = signal<UserAccount | null>(null);

  readonly status = this.statusSignal.asReadonly();
  /** The signed-in user (from the API's `UserDto`), or `null`. */
  readonly user = this.userSignal.asReadonly();
  readonly isAuthenticated = computed(() => this.userSignal() !== null);
  /** Synchronous stream of `user`, for services that react to sign-in/out. */
  readonly userChanges: Observable<UserAccount | null> =
    this.userSubject.asObservable();

  constructor() {
    this.events.events
      .pipe(takeUntilDestroyed())
      .subscribe((event) => this.receive(event));
    const onVisibilityChange = () => {
      if (this.recheckWhenVisible && !this.hidden()) {
        this.recheck();
      }
    };
    this.document.addEventListener('visibilitychange', onVisibilityChange);
    inject(DestroyRef).onDestroy(() =>
      this.document.removeEventListener('visibilitychange', onVisibilityChange),
    );
  }

  /**
   * Finds the browser's session at startup (or when the user retries) by
   * calling `refresh-token`: the cookie is invisible to the application. Skips
   * the call when the session hint says no session can exist. Never throws.
   */
  async restore(): Promise<SessionStatus> {
    removeLegacyHandover(this.window);
    if (this.userSignal()) {
      return this.statusSignal();
    }
    if (!this.hint.present()) {
      this.statusSignal.set('anonymous');
      return 'anonymous';
    }
    this.statusSignal.set('restoring');
    await firstValueFrom(this.refresh().pipe(catchError(() => of(null))));
    if (this.statusSignal() === 'restoring') {
      this.statusSignal.set('anonymous');
    }
    return this.statusSignal();
  }

  /**
   * Signs in. On success the API sets the refresh cookie and, if the browser
   * held another session (any user), revokes it; the other tabs are told to
   * re-check. A failed sign-in leaves the current session untouched, here and
   * in the API.
   */
  async login(identifier: string, password: string): Promise<LoginResult> {
    try {
      const { tokens, seq } = await this.lock.run(async () => {
        const tokens = await firstValueFrom(
          this.api
            .login({ identifier, password, deviceName: this.config.deviceName })
            .pipe(timeout(this.timing.requestTimeoutMs)),
        );
        // Under the lock: ordered with the other tabs' changes of the cookie.
        this.hint.set();
        return { tokens, seq: this.sequence.next(this.lastSequence) };
      });
      this.noteChange(seq);
      this.remoteChangePending = false;
      this.recheckWhenVisible = false;
      this.cooldownUntil = 0;
      this.apply(tokens, { navigateOnSwitch: false });
      this.announce('SIGNED_IN', seq);
      return { ok: true, user: tokens.user };
    } catch (error) {
      const { status, errorCode, retryAfterSeconds } = toApiError(error);
      reportBrowserModeRefusal(status, errorCode);
      return {
        ok: false,
        failure: loginFailure(status, errorCode),
        retryAfterSeconds,
      };
    }
  }

  /**
   * Ends the session of this browser: local state is cleared at once, then the
   * API revokes the cookie's session (shared by Portal and Admin) and deletes
   * the cookie, and the other tabs are told to clear theirs. Resolves `false`
   * when the API did not confirm it: the session may then still exist and
   * comes back on the next page load; the other tabs are not told.
   */
  async signOut(options: { navigate?: boolean } = {}): Promise<boolean> {
    this.clear();
    // Changes made before this sign-out began are no longer of interest.
    this.noteChange(this.sequence.current());
    let confirmed = false;
    try {
      const seq = await this.lock.run(async () => {
        await firstValueFrom(
          this.api.logout().pipe(timeout(this.timing.requestTimeoutMs)),
          { defaultValue: undefined },
        );
        this.hint.clear();
        return this.sequence.next(this.lastSequence);
      });
      this.noteChange(seq);
      confirmed = true;
      this.announce('SIGNED_OUT', seq);
    } catch (error) {
      const { status, errorCode } = toApiError(error);
      reportBrowserModeRefusal(status, errorCode);
    }
    if (options.navigate ?? true) {
      await this.router.navigate(
        [this.config.loginPath],
        confirmed
          ? {}
          : { queryParams: { reason: SIGN_OUT_INCOMPLETE_REASON } },
      );
    }
    return confirmed;
  }

  // ApiAuthHandler -----------------------------------------------------------

  accessToken(): Observable<string | null> {
    const tokens = this.tokens;
    if (!tokens) {
      return of(null);
    }
    const now = this.now();
    if (now < tokens.accessTokenExpiresAt - ACCESS_TOKEN_RENEWAL_MARGIN_MS) {
      return of(tokens.accessToken);
    }
    if (now < this.cooldownUntil && now < tokens.accessTokenExpiresAt) {
      return of(tokens.accessToken); // Still valid; renewal is backing off.
    }
    return this.refresh();
  }

  renewAfterUnauthorized(rejectedToken: string): Observable<string | null> {
    if (!this.tokens) {
      return of(null);
    }
    // Another request may already have renewed the token: use that one.
    if (this.tokens.accessToken !== rejectedToken) {
      return of(this.tokens.accessToken);
    }
    return this.refresh();
  }

  sessionRejected(): void {
    this.expire();
  }

  sessionGeneration(): number {
    return this.generation;
  }

  // Events from other tabs ---------------------------------------------------

  private receive(event: SessionEvent): void {
    if (event.seq <= this.lastSequence) {
      return; // Not newer than what this tab already knows: stale.
    }
    this.noteChange(event.seq);
    switch (event.type) {
      case 'SIGNED_OUT': {
        // The sender's logout already revoked the session and deleted the
        // cookie: clear locally, without a logout request of our own.
        const wasSignedIn = this.userSignal() !== null;
        this.remoteChangePending = false;
        this.recheckWhenVisible = false;
        this.clear();
        if (wasSignedIn) {
          void this.router.navigate([this.config.loginPath], {
            queryParams: {
              reason: SIGNED_OUT_ELSEWHERE_REASON,
              returnUrl: this.router.url,
            },
          });
        }
        return;
      }
      case 'SESSION_ENDED':
        this.remoteChangePending = false;
        this.recheckWhenVisible = false;
        this.expire();
        return;
      case 'SIGNED_IN':
      case 'USER_CHANGED':
        // The cookie may now hold another session, possibly of another user.
        // Nothing in the event is trusted: the held access token is no longer
        // used, and the session is checked with the API through the cookie.
        this.remoteChangePending = true;
        if (this.tokens) {
          this.tokens = { ...this.tokens, accessTokenExpiresAt: 0 };
        }
        if (this.hidden()) {
          this.recheckWhenVisible = true; // A request from this tab checks sooner.
        } else {
          this.recheck();
        }
        return;
    }
  }

  /** Checks the session after another tab's sign-in. Never announces anything. */
  private recheck(): void {
    this.recheckWhenVisible = false;
    const wasSignedIn = this.userSignal() !== null;
    this.refresh().subscribe({
      next: (token) => {
        if (token && !wasSignedIn) {
          this.leaveLoginPage();
        }
      },
      error: () => undefined, // Transient: the session state is kept.
    });
  }

  /** A tab showing the login page continues where it was going once signed in elsewhere. */
  private leaveLoginPage(): void {
    const current = this.router.parseUrl(this.router.url);
    const path =
      '/' +
      (current.root.children['primary']?.segments ?? [])
        .map((segment) => segment.path)
        .join('/');
    if (path !== this.config.loginPath) {
      return;
    }
    const returnUrl = current.queryParamMap.get('returnUrl');
    void this.router.navigateByUrl(safeReturnUrl(returnUrl) ?? '/', {
      replaceUrl: true,
    });
  }

  // --------------------------------------------------------------------------

  /**
   * Renews the access token through the refresh cookie. Emits the new access
   * token, or `null` when the session is over (it is then ended locally).
   * Transient failures keep the session, start a cool-down and are re-thrown.
   */
  private refresh(): Observable<string | null> {
    if (this.refreshInFlight) {
      return this.refreshInFlight;
    }
    if (this.now() < this.cooldownUntil) {
      if (!this.userSignal()) {
        this.statusSignal.set('unavailable');
      }
      return throwError(() => new SessionUnavailableError());
    }
    const epoch = this.epoch;
    this.refreshInFlight = defer(() => this.renew(epoch)).pipe(
      finalize(() => (this.refreshInFlight = null)),
      // One HTTP request for all subscribers, completed even if they unsubscribe,
      // so a rotated cookie's access token is never lost.
      shareReplay({ bufferSize: 1, refCount: false }),
    );
    return this.refreshInFlight;
  }

  private async renew(epoch: number): Promise<string | null> {
    for (let round = 1; ; round++) {
      const outcome = await this.lock.run(() => this.rotate());
      if (epoch !== this.epoch) {
        return this.settle(outcome, epoch); // Cleared meanwhile: dropped there.
      }
      // Another tab announced a newer change (a sign-in, say) while this answer
      // was on its way: it may describe the previous session. Ask again.
      const overtaken =
        outcome.kind !== 'failed' &&
        outcome.seq !== null &&
        outcome.seq < this.lastSequence;
      if (!overtaken || round >= MAX_REFRESH_ROUNDS) {
        return this.settle(outcome, epoch);
      }
    }
  }

  /**
   * Calls `refresh-token`, retrying a 409 at most twice. A 409 never revokes
   * the session or changes the cookie; it means another request rotated the
   * cookie first. The retries finish well within the API's 10-second grace
   * period, so a stale cookie is never presented after it (which would revoke
   * the session as token reuse). Runs under the auth lock, so the hint and the
   * change's number are ordered with the other tabs' changes of the cookie.
   */
  private async rotate(): Promise<RefreshOutcome> {
    for (let attempt = 1; ; attempt++) {
      try {
        const tokens = await firstValueFrom(
          this.api.refresh().pipe(timeout(this.timing.requestTimeoutMs)),
        );
        this.hint.set();
        return {
          kind: 'renewed',
          tokens,
          seq: this.sequence.next(this.lastSequence),
        };
      } catch (error) {
        const { status } = toApiError(error);
        if (status === 401) {
          this.hint.clear();
          return { kind: 'ended', seq: this.sequence.next(this.lastSequence) };
        }
        if (status !== 409) {
          return { kind: 'failed', error };
        }
        if (attempt >= MAX_REFRESH_ATTEMPTS) {
          // The cookie is stale (its successor was lost, e.g. in a reload during
          // a refresh). No logout call: it would revoke whatever session the
          // cookie names by then, possibly a newer one. Dropping the hint stops
          // the next page load from presenting a stale cookie; the next sign-in
          // revokes its session.
          this.hint.clear();
          return {
            kind: 'conflict',
            seq: this.sequence.next(this.lastSequence),
          };
        }
        await delay(this.timing.conflictRetryDelayMs(attempt));
      }
    }
  }

  private settle(outcome: RefreshOutcome, epoch: number): string | null {
    if (epoch !== this.epoch) {
      return null; // Signed out (or in again) while the refresh was running.
    }
    switch (outcome.kind) {
      case 'renewed': {
        // A switch found by a check that another tab asked for was announced
        // by that tab already.
        const announce = !this.remoteChangePending;
        this.remoteChangePending = false;
        this.cooldownUntil = 0;
        this.noteChange(outcome.seq);
        const switched = this.apply(outcome.tokens, { navigateOnSwitch: true });
        if (switched && announce) {
          this.announce('USER_CHANGED', outcome.seq);
        }
        return outcome.tokens.accessToken;
      }
      case 'ended':
      case 'conflict':
        this.remoteChangePending = false;
        this.noteChange(outcome.seq);
        this.expire();
        this.announce('SESSION_ENDED', outcome.seq);
        return null;
      case 'failed': {
        // Not a confirmed end: nothing is announced.
        const { status, errorCode, retryAfterSeconds } = toApiError(
          outcome.error,
        );
        reportBrowserModeRefusal(status, errorCode);
        this.cooldownUntil =
          this.now() +
          (retryAfterSeconds !== null
            ? retryAfterSeconds * 1000
            : this.timing.transientCooldownMs);
        if (!this.userSignal()) {
          this.statusSignal.set('unavailable');
        }
        throw outcome.error;
      }
    }
  }

  /**
   * Applies a login or refresh response. When it belongs to another user than
   * the one signed in here (another tab signed in to the shared cookie), the
   * previous user's token, user and organization state are cleared first.
   * Returns whether the user was switched.
   */
  private apply(
    tokens: AuthTokens,
    options: { readonly navigateOnSwitch: boolean },
  ): boolean {
    const previous = this.userSignal();
    const switched = previous !== null && previous.id !== tokens.user.id;
    if (switched) {
      this.clear();
    }
    const lifetime =
      accessTokenLifetimeMs(tokens.accessToken) ??
      Date.parse(tokens.accessTokenExpiresAt) - Date.now();
    this.tokens = {
      accessToken: tokens.accessToken,
      accessTokenExpiresAt: this.now() + lifetime,
    };
    this.setUser(tokens.user);
    this.statusSignal.set('authenticated');
    if (switched && options.navigateOnSwitch) {
      void this.router.navigateByUrl('/', { replaceUrl: true });
    }
    return switched;
  }

  /** The session ended without the user signing out: show the login page. */
  private expire(): void {
    const wasSignedIn = this.userSignal() !== null;
    this.clear();
    if (wasSignedIn) {
      void this.router.navigate([this.config.loginPath], {
        queryParams: {
          reason: SESSION_EXPIRED_REASON,
          returnUrl: this.router.url,
        },
      });
    }
  }

  private clear(): void {
    this.epoch++;
    this.tokens = null;
    this.setUser(null);
    this.statusSignal.set('anonymous');
  }

  private noteChange(seq: number | null): void {
    if (seq !== null) {
      this.lastSequence = Math.max(this.lastSequence, seq);
    }
  }

  /** Without a number (no storage) a change is not announced: it could not be ordered. */
  private announce(type: SessionEventType, seq: number | null): void {
    if (seq !== null) {
      this.events.publish(type, seq);
    }
  }

  private hidden(): boolean {
    return this.document.visibilityState === 'hidden';
  }

  private setUser(user: UserAccount | null): void {
    if ((this.userSignal()?.id ?? null) !== (user?.id ?? null)) {
      this.generation++;
    }
    this.userSignal.set(user);
    this.userSubject.next(user);
  }
}

function loginFailure(status: number, errorCode: string | null): LoginFailure {
  if (errorCode === AuthErrorCodes.InvalidCredentials || status === 401) {
    return 'invalid-credentials';
  }
  if (errorCode === AuthErrorCodes.AccountSuspended) {
    return 'account-suspended';
  }
  if (status === 429) {
    return 'rate-limited';
  }
  if (status === 400 && errorCode !== AuthErrorCodes.ClientModeInvalid) {
    return 'invalid-request';
  }
  return 'unavailable';
}

const BROWSER_MODE_REFUSALS: readonly string[] = [
  AuthErrorCodes.ClientModeInvalid,
  AuthErrorCodes.BrowserOriginNotAllowed,
  AuthErrorCodes.BrowserContentTypeInvalid,
  AuthErrorCodes.RefreshTokenNotAllowedInBody,
];

/**
 * The API's browser-mode guard refused the request: a deployment problem
 * (origin not allowed, not same-origin), not a sign-out. Reported for
 * operators with status and code only; never with any token.
 */
function reportBrowserModeRefusal(
  status: number,
  errorCode: string | null,
): void {
  if (errorCode && BROWSER_MODE_REFUSALS.includes(errorCode)) {
    console.error(
      `FreightPlatform: the API refused a browser authentication request (HTTP ${status}, ${errorCode}). ` +
        'Serve the application and the API from one origin listed in BrowserSession:AllowedOrigins.',
    );
  }
}

/**
 * Removes refresh tokens that the previous (body-token) version of the web
 * clients handed over between page loads in `sessionStorage` under
 * `fp.<app>.handover`. Browser mode never stores a refresh token.
 */
function removeLegacyHandover(window: Window | null): void {
  try {
    const storage = window?.sessionStorage;
    if (!storage) {
      return;
    }
    const legacy: string[] = [];
    for (let index = 0; index < storage.length; index++) {
      const key = storage.key(index);
      if (key && /^fp\..+\.handover$/.test(key)) {
        legacy.push(key);
      }
    }
    legacy.forEach((key) => storage.removeItem(key));
  } catch {
    // Storage disabled: nothing can have been handed over.
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
