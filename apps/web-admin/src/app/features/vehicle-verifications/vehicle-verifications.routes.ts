import { Routes } from '@angular/router';

const label = 'Agreement Verification';

/**
 * Platform review of operating agreements (`/agreement-verifications`). The
 * admin layout already requires the global `PLATFORM_ADMIN` role, which is
 * what the API requires on every review request.
 */
export default [
  {
    path: '',
    data: { breadcrumb: label },
    children: [
      {
        path: '',
        title: label,
        loadComponent: () =>
          import('./agreement-queue-page').then((m) => m.AgreementQueuePage),
      },
      {
        path: ':vehicleId/:agreementId',
        title: 'Agreement review',
        data: { breadcrumb: 'Agreement review' },
        loadComponent: () =>
          import('./agreement-review-page').then((m) => m.AgreementReviewPage),
      },
    ],
  },
] satisfies Routes;
