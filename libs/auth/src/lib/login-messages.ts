import {
  LoginResult,
  SESSION_EXPIRED_REASON,
  SESSION_UNAVAILABLE_REASON,
  SIGNED_OUT_ELSEWHERE_REASON,
  SIGN_OUT_INCOMPLETE_REASON,
} from './auth-session';

/** User-facing text for a failed sign-in. Never reveals whether an account exists. */
export function loginFailureMessage(
  result: Extract<LoginResult, { ok: false }>,
): string {
  switch (result.failure) {
    case 'invalid-credentials':
      return 'The identifier or password is incorrect, or the account is temporarily locked.';
    case 'account-suspended':
      return 'This account is suspended. Contact support for help.';
    case 'rate-limited':
      return result.retryAfterSeconds
        ? `Too many sign-in attempts. Try again in ${result.retryAfterSeconds} seconds.`
        : 'Too many sign-in attempts. Try again later.';
    case 'invalid-request':
      return 'Check the identifier and password and try again.';
    case 'unavailable':
      return 'The service could not be reached. Try again in a moment.';
  }
}

/** Text shown on the login page for its `reason` query parameter, if any. */
export function loginReasonNotice(reason: string | undefined): string | null {
  switch (reason) {
    case SESSION_EXPIRED_REASON:
      return 'Your session has ended. Sign in again to continue.';
    case SESSION_UNAVAILABLE_REASON:
      return "We couldn't check your session because the service could not be reached. Try again, or sign in.";
    case SIGNED_OUT_ELSEWHERE_REASON:
      return 'You signed out in another tab or window. Sign in again to continue.';
    case SIGN_OUT_INCOMPLETE_REASON:
      return "The service didn't confirm the sign-out, so this browser may still be signed in. Sign out again to finish.";
    default:
      return null;
  }
}
