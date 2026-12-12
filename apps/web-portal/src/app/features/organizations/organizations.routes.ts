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
        // Fallback text: the profile and edit pages show the organization's
        // name once loaded.
        data: { breadcrumb: 'Hồ sơ tổ chức' },
        children: [
          {
            path: '',
            title: 'Hồ sơ tổ chức',
            loadComponent: () =>
              import('./organization-profile-page').then(
                (m) => m.OrganizationProfilePage,
              ),
          },
          {
            path: 'members',
            data: { breadcrumb: 'Thành viên' },
            children: [
              {
                path: '',
                title: 'Thành viên tổ chức',
                loadComponent: () =>
                  import('./organization-members-page').then(
                    (m) => m.OrganizationMembersPage,
                  ),
              },
              {
                path: ':memberId',
                title: 'Chi tiết thành viên',
                // Fallback text: the page shows the member's name once loaded.
                data: { breadcrumb: 'Chi tiết thành viên' },
                loadComponent: () =>
                  import('./organization-member-detail-page').then(
                    (m) => m.OrganizationMemberDetailPage,
                  ),
              },
            ],
          },
          {
            path: 'invitations',
            title: 'Lời mời tổ chức',
            data: { breadcrumb: 'Lời mời' },
            loadComponent: () =>
              import('./organization-invitations-page').then(
                (m) => m.OrganizationInvitationsPage,
              ),
          },
          {
            path: 'edit',
            title: 'Chỉnh sửa hồ sơ tổ chức',
            data: { breadcrumb: 'Chỉnh sửa' },
            loadComponent: () =>
              import('./organization-edit-page').then(
                (m) => m.OrganizationEditPage,
              ),
          },
        ],
      },
    ],
  },
] satisfies Routes;
