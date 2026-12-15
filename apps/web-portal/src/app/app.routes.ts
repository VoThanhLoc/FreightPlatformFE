import { Routes } from '@angular/router';
import { authGuard, guestGuard } from '@freight-platform/permissions';
import { AccessDeniedPage, NotFoundPage } from '@freight-platform/ui';
import { PortalLayout } from './layout/portal-layout';

export const appRoutes: Routes = [
  {
    path: 'login',
    title: 'Sign in',
    canActivate: [guestGuard],
    loadComponent: () =>
      import('./features/login/login-page').then((m) => m.LoginPage),
  },
  {
    // Every page of the portal requires a signed-in user.
    path: '',
    component: PortalLayout,
    canActivate: [authGuard],
    canActivateChild: [authGuard],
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
        path: 'vehicles',
        loadChildren: () => import('./features/vehicles/vehicles.routes'),
      },
      {
        path: 'vehicle-agreements',
        loadChildren: () =>
          import('./features/vehicles/my-vehicle-agreements.routes'),
      },
      {
        path: 'drivers',
        loadChildren: () => import('./features/drivers/drivers.routes'),
      },
      {
        path: 'shipments',
        loadChildren: () => import('./features/shipments/shipments.routes'),
      },
      {
        path: 'quotations',
        loadChildren: () => import('./features/quotations/quotations.routes'),
      },
      {
        path: 'contracts',
        loadChildren: () => import('./features/contracts/contracts.routes'),
      },
      {
        path: 'tracking',
        loadChildren: () => import('./features/tracking/tracking.routes'),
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
