import { Routes } from '@angular/router';
import { FeaturePlaceholderPage } from '@freight-platform/ui';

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
      // A placeholder until M2 step 3 (profile), so the list's links and a
      // created organization lead somewhere honest instead of "Page not found".
      {
        path: ':organizationId',
        title: 'Hồ sơ tổ chức',
        data: { breadcrumb: 'Hồ sơ tổ chức', heading: 'Hồ sơ tổ chức' },
        component: FeaturePlaceholderPage,
      },
    ],
  },
] satisfies Routes;
