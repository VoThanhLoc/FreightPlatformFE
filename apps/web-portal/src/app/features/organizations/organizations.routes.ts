import { Routes } from '@angular/router';

const label = 'Tổ chức';

export default [
  {
    path: '',
    data: { breadcrumb: label },
    children: [
      {
        path: '',
        title: label,
        loadComponent: () =>
          import('./organization-list-page').then(
            (m) => m.OrganizationListPage,
          ),
      },
      // Before ':organizationId', so "new" is never taken for an id.
      {
        path: 'new',
        title: 'Tạo tổ chức',
        data: { breadcrumb: 'Tạo tổ chức' },
        loadComponent: () =>
          import('./organization-create-page').then(
            (m) => m.OrganizationCreatePage,
          ),
      },
      {
        path: ':organizationId',
        title: 'Hồ sơ tổ chức',
        // Fallback text: the page shows the organization's name once loaded.
        data: { breadcrumb: 'Hồ sơ tổ chức' },
        loadComponent: () =>
          import('./organization-profile-page').then(
            (m) => m.OrganizationProfilePage,
          ),
      },
    ],
  },
] satisfies Routes;
