import { inject } from '@angular/core';
import {
  CanActivateChildFn,
  CanActivateFn,
  Router,
  RouterStateSnapshot,
  UrlTree,
} from '@angular/router';
import {
  AUTH_CONFIG,
  AuthConfig,
  AuthSession,
  SESSION_UNAVAILABLE_REASON,
  SessionStatus,
} from '@freight-platform/auth';
import { AccessDecision, AccessRequirement } from './access';
import { AccessControl } from './access-control';

/** Query parameter value telling the Access Denied page why access was refused. */
export const ORGANIZATION_REQUIRED_REASON = 'organization-required';

type Guard = CanActivateFn & CanActivateChildFn;

/**
 * Allows signed-in users; others are sent to the login page with a return URL
 * (and `reason=unavailable` when the session could not be checked).
 */
export const authGuard: Guard = (_route, state) => {
  const session = inject(AuthSession);
  return (
    session.isAuthenticated() ||
    loginRedirect(inject(Router), inject(AUTH_CONFIG), state, session.status())
  );
};

/** For the login page: signed-in users are sent to the application instead. */
export const guestGuard: CanActivateFn = () =>
  !inject(AuthSession).isAuthenticated() || inject(Router).parseUrl('/');

/**
 * Allows the route when `requirement` is met. Unauthenticated users go to the
 * login page; signed-in users who are not allowed go to the Access Denied page
 * (with `reason=organization-required` when they lack an active organization).
 */
export function requireAccess(requirement: AccessRequirement): Guard {
  return async (_route, state) => {
    // Inject before awaiting: the injection context ends at the first `await`.
    const accessControl = inject(AccessControl);
    const router = inject(Router);
    const config = inject(AUTH_CONFIG);
    const session = inject(AuthSession);
    const decision = await accessControl.decideWhenReady(requirement);
    return (
      decision === 'granted' ||
      redirectFor(decision, router, config, state, session.status())
    );
  };
}

function redirectFor(
  decision: Exclude<AccessDecision, 'granted'>,
  router: Router,
  config: AuthConfig,
  state: RouterStateSnapshot,
  status: SessionStatus,
): UrlTree {
  if (decision === 'unauthenticated') {
    return loginRedirect(router, config, state, status);
  }
  return router.createUrlTree([config.accessDeniedPath], {
    queryParams:
      decision === 'organization-required'
        ? { reason: ORGANIZATION_REQUIRED_REASON }
        : {},
  });
}

function loginRedirect(
  router: Router,
  config: AuthConfig,
  state: RouterStateSnapshot,
  status: SessionStatus,
): UrlTree {
  return router.createUrlTree([config.loginPath], {
    queryParams:
      status === 'unavailable'
        ? { reason: SESSION_UNAVAILABLE_REASON, returnUrl: state.url }
        : { returnUrl: state.url },
  });
}
