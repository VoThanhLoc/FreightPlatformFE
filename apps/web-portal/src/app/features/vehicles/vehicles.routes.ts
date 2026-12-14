import { Routes } from '@angular/router';

const label = 'Phương tiện';

export default [
  {
    path: '',
    data: { breadcrumb: label },
    children: [
      {
        path: '',
        title: label,
        loadComponent: () =>
          import('./vehicle-list-page').then((m) => m.VehicleListPage),
      },
      {
        // Before ':vehicleId', which would otherwise match it.
        path: 'new',
        title: 'Đăng ký phương tiện',
        data: { breadcrumb: 'Đăng ký phương tiện' },
        loadComponent: () =>
          import('./vehicle-register-page').then((m) => m.VehicleRegisterPage),
      },
      {
        path: ':vehicleId',
        // Fallback text: the detail and edit pages show the licence plate
        // once loaded.
        data: { breadcrumb: 'Chi tiết phương tiện' },
        children: [
          {
            path: '',
            title: 'Chi tiết phương tiện',
            loadComponent: () =>
              import('./vehicle-detail-page').then((m) => m.VehicleDetailPage),
          },
          {
            path: 'edit',
            title: 'Chỉnh sửa phương tiện',
            data: { breadcrumb: 'Chỉnh sửa' },
            loadComponent: () =>
              import('./vehicle-edit-page').then((m) => m.VehicleEditPage),
          },
          {
            // Before 'agreements/:agreementId', which would otherwise match it.
            path: 'agreements/new',
            title: 'Tạo hợp đồng khai thác',
            data: { breadcrumb: 'Tạo hợp đồng khai thác' },
            loadComponent: () =>
              import('./vehicle-agreement-create-page').then(
                (m) => m.VehicleAgreementCreatePage,
              ),
          },
          {
            // One item in the trail: there is no page at `…/agreements`
            // (the list is the detail page's agreements tab).
            path: 'agreements/:agreementId',
            title: 'Hợp đồng khai thác',
            // Fallback text: the page shows the agreement type once loaded.
            data: { breadcrumb: 'Hợp đồng khai thác' },
            loadComponent: () =>
              import('./vehicle-agreement-detail-page').then(
                (m) => m.VehicleAgreementDetailPage,
              ),
          },
        ],
      },
    ],
  },
] satisfies Routes;
