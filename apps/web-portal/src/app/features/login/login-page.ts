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
import { LoginCredentials, LoginPanel } from '@freight-platform/ui';
import { safeReturnUrl } from '@freight-platform/utils';
import { ButtonModule } from 'primeng/button';

/**
 * Portal sign-in. Any active account may use the portal. When the session
 * could not be checked, or the sign-out was not confirmed, it offers to try
 * again instead of treating the browser as signed out.
 */
@Component({
  selector: 'fp-login-page',
  imports: [ButtonModule, LoginPanel],
  template: `
    <fp-ui-login-panel
      productName="FreightPlatform"
      productLabel="Portal"
      [busy]="busy()"
      [error]="error()"
      [notice]="notice()"
      (submitted)="signIn($event)"
    >
      @if (reason() === unavailableReason) {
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
          (click)="signOutAgain()"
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
  protected readonly notice = computed(() => loginReasonNotice(this.reason()));

  protected async signIn({ identifier, password }: LoginCredentials) {
    this.busy.set(true);
    this.error.set(null);
    const result = await this.session.login(identifier, password);
    this.busy.set(false);
    if (!result.ok) {
      this.error.set(loginFailureMessage(result));
      return;
    }
    await this.router.navigateByUrl(safeReturnUrl(this.returnUrl()) ?? '/');
  }

  /** Checks the browser's session again (after the service could not be reached). */
  protected async retry() {
    this.busy.set(true);
    this.error.set(null);
    const status = await this.session.restore();
    this.busy.set(false);
    if (status === 'authenticated') {
      await this.router.navigateByUrl(safeReturnUrl(this.returnUrl()) ?? '/');
    } else if (status === 'anonymous') {
      await this.router.navigate([], {
        queryParams: { reason: null },
        queryParamsHandling: 'merge',
      });
    } else {
      this.error.set(
        'The service still could not be reached. Try again in a moment.',
      );
    }
  }

  protected async signOutAgain() {
    this.busy.set(true);
    this.error.set(null);
    const confirmed = await this.session.signOut({ navigate: false });
    this.busy.set(false);
    if (confirmed) {
      await this.router.navigate([], { queryParams: { reason: null } });
    } else {
      this.error.set(
        'The sign-out still could not be confirmed. Try again in a moment.',
      );
    }
  }
}
