import { inject } from '@angular/core';
import { CanActivateChildFn, CanActivateFn, Router } from '@angular/router';
import { AuthSession } from '@freight-platform/auth';
import { authGuard, isPlatformAdmin } from '@freight-platform/permissions';

type Guard = CanActivateFn & CanActivateChildFn;

/**
 * The admin application is for platform administrators only. Signed-out users
 * go to the login page (`authGuard`); a signed-in account without
 * `PLATFORM_ADMIN` also goes there, where it is told so. The account's session
 * is kept: Portal and Admin share one browser session, and Admin never ends a
 * valid Portal session because the account is not an administrator.
 * The API authorizes every administrative request on its own.
 */
export const adminGuard: Guard = (route, state) => {
  const user = inject(AuthSession).user();
  if (!user) {
    return authGuard(route, state);
  }
  return (
    isPlatformAdmin(user) ||
    inject(Router).createUrlTree(['/login'], {
      queryParams: { returnUrl: state.url },
    })
  );
};

/** The login page is for everyone except signed-in platform administrators. */
export const adminLoginGuard: CanActivateFn = () => {
  const user = inject(AuthSession).user();
  return !user || !isPlatformAdmin(user) || inject(Router).parseUrl('/');
};
