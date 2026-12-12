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
      // Placeholders until M2 steps 2 (create) and 3 (profile), so the list's
      // links lead somewhere honest instead of "Page not found".
      {
        path: 'new',
        title: 'Tạo tổ chức',
        data: { breadcrumb: 'Tạo tổ chức', heading: 'Tạo tổ chức' },
        component: FeaturePlaceholderPage,
      },
      {
        path: ':organizationId',
        title: 'Hồ sơ tổ chức',
        data: { breadcrumb: 'Hồ sơ tổ chức', heading: 'Hồ sơ tổ chức' },
        component: FeaturePlaceholderPage,
      },
    ],
  },
] satisfies Routes;
