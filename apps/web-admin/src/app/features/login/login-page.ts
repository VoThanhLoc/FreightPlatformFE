import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  signal,
} from '@angular/core';
import { Router } from '@angular/router';
import {
  AuthSession,
  loginFailureMessage,
  loginReasonNotice,
  SESSION_UNAVAILABLE_REASON,
  SIGN_OUT_INCOMPLETE_REASON,
} from '@freight-platform/auth';
import { isPlatformAdmin } from '@freight-platform/permissions';
import { LoginCredentials, LoginPanel } from '@freight-platform/ui';
import { safeReturnUrl } from '@freight-platform/utils';
import { ButtonModule } from 'primeng/button';

export const NOT_ADMIN_MESSAGE =
  'This account does not have platform administrator access.';

/**
 * Admin sign-in. Only accounts with the global `PLATFORM_ADMIN` role may use
 * the admin application.
 *
 * Portal and Admin share one browser session (one origin, one refresh
 * cookie). A signed-in account without the role is therefore never signed out
 * automatically: that would also end its Portal session. The page says so,
 * offers an explicit "Sign out", and explains that signing in with another
 * account replaces the shared session.
 */
@Component({
  selector: 'fpa-login-page',
  imports: [ButtonModule, LoginPanel],
  template: `
    <fp-ui-login-panel
      productName="FreightPlatform"
      productLabel="Admin"
      [busy]="busy()"
      [error]="shownError()"
      [notice]="notice()"
      (submitted)="signIn($event)"
    >
      @if (nonAdmin(); as account) {
        <p class="signed-in-account">
          Signed in as <strong>{{ account.fullName }}</strong>. Signing in with
          another account replaces the session that the Portal and Admin share
          in this browser.
        </p>
        <button
          pButton
          type="button"
          severity="secondary"
          [outlined]="true"
          [disabled]="busy()"
          (click)="signOut()"
        >
          Sign out
        </button>
      } @else if (reason() === unavailableReason) {
        <button
          pButton
          type="button"
          severity="secondary"
          [outlined]="true"
          [disabled]="busy()"
          (click)="retry()"
        >
          Try again
        </button>
      } @else if (reason() === signOutIncompleteReason) {
        <button
          pButton
          type="button"
          severity="secondary"
          [outlined]="true"
          [disabled]="busy()"
          (click)="signOut()"
        >
          Sign out again
        </button>
      }
    </fp-ui-login-panel>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LoginPage {
  private readonly session = inject(AuthSession);
  private readonly router = inject(Router);

  /** Query parameters, bound by `withComponentInputBinding`. */
  readonly returnUrl = input<string>();
  readonly reason = input<string>();

  protected readonly unavailableReason = SESSION_UNAVAILABLE_REASON;
  protected readonly signOutIncompleteReason = SIGN_OUT_INCOMPLETE_REASON;
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  /** The signed-in account, when it lacks `PLATFORM_ADMIN`. */
  protected readonly nonAdmin = computed(() => {
    const user = this.session.user();
    return user && !isPlatformAdmin(user) ? user : null;
  });
  protected readonly shownError = computed(
    () => this.error() ?? (this.nonAdmin() ? NOT_ADMIN_MESSAGE : null),
  );
  protected readonly notice = computed(() =>
    this.nonAdmin() ? null : loginReasonNotice(this.reason()),
  );

  protected async signIn({ identifier, password }: LoginCredentials) {
    this.busy.set(true);
    this.error.set(null);
    const result = await this.session.login(identifier, password);
    this.busy.set(false);
    if (!result.ok) {
      this.error.set(loginFailureMessage(result));
      return;
    }
    if (isPlatformAdmin(result.user)) {
      await this.router.navigateByUrl(safeReturnUrl(this.returnUrl()) ?? '/');
    }
    // Otherwise the new session is kept and the page shows NOT_ADMIN_MESSAGE.
  }

  /** Checks the browser's session again (after the service could not be reached). */
  protected async retry() {
    this.busy.set(true);
    this.error.set(null);
    const status = await this.session.restore();
    this.busy.set(false);
    if (status === 'authenticated' && !this.nonAdmin()) {
      await this.router.navigateByUrl(safeReturnUrl(this.returnUrl()) ?? '/');
    } else if (status === 'unavailable') {
      this.error.set(
        'The service still could not be reached. Try again in a moment.',
      );
    }
  }

  /** Explicit sign-out of the shared Portal/Admin session. */
  protected async signOut() {
    this.busy.set(true);
    this.error.set(null);
    const confirmed = await this.session.signOut({ navigate: false });
    this.busy.set(false);
    if (confirmed) {
      await this.router.navigate([], { queryParams: { reason: null } });
    } else {
      this.error.set(
        'The sign-out could not be confirmed. Try again in a moment.',
      );
      await this.router.navigate([], {
        queryParams: { reason: SIGN_OUT_INCOMPLETE_REASON },
      });
    }
  }
}
