import { Routes } from '@angular/router';
import { adminGuard, adminLoginGuard } from './admin-guards';
import { AccessDeniedPage, NotFoundPage } from '@freight-platform/ui';
import { AdminLayout } from './layout/admin-layout';

export const appRoutes: Routes = [
  {
    path: 'login',
    title: 'Sign in',
    canActivate: [adminLoginGuard],
    loadComponent: () =>
      import('./features/login/login-page').then((m) => m.LoginPage),
  },
  {
    // Platform administrators only (global PLATFORM_ADMIN role); other signed-in
    // accounts are sent to the login page, which keeps their shared session.
    path: '',
    component: AdminLayout,
    canActivate: [adminGuard],
    canActivateChild: [adminGuard],
    children: [
      {
        path: '',
        children: [
          { path: '', pathMatch: 'full', redirectTo: 'dashboard' },
          {
            path: 'dashboard',
            loadChildren: () => import('./features/dashboard/dashboard.routes'),
          },
          {
            path: 'organizations',
            loadChildren: () =>
              import('./features/organizations/organizations.routes'),
          },
          {
            path: 'users',
            loadChildren: () => import('./features/users/users.routes'),
          },
          {
            path: 'agreement-verifications',
            loadChildren: () =>
              import('./features/vehicle-verifications/vehicle-verifications.routes'),
          },
          {
            path: 'system-configuration',
            loadChildren: () =>
              import('./features/system-configuration/system-configuration.routes'),
          },
          {
            path: 'platform-fees',
            loadChildren: () =>
              import('./features/platform-fees/platform-fees.routes'),
          },
          {
            path: 'audit-logs',
            loadChildren: () =>
              import('./features/audit-logs/audit-logs.routes'),
          },
        ],
      },
      {
        path: 'access-denied',
        title: 'Access denied',
        data: { breadcrumb: 'Access denied' },
        component: AccessDeniedPage,
      },
      {
        path: '**',
        title: 'Page not found',
        data: { breadcrumb: 'Page not found' },
        component: NotFoundPage,
      },
    ],
  },
];
