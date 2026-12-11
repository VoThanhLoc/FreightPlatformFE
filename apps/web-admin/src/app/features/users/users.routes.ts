import { Routes } from '@angular/router';
import { IdentityPermissions } from '@freight-platform/models';
import { requireAccess } from '@freight-platform/permissions';

const label = 'Users';

export default [
  {
    path: '',
    title: label,
    data: { breadcrumb: label },
    // Platform-level permission (the account's global roles), never an
    // organization permission. The API checks it again on every lookup.
    canActivate: [
      requireAccess({ platformPermissions: [IdentityPermissions.UserRead] }),
    ],
    loadComponent: () =>
      import('./user-lookup-page').then((m) => m.UserLookupPage),
  },
] satisfies Routes;
