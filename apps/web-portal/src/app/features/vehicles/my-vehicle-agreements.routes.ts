import { Routes } from '@angular/router';
import { VEHICLE_AGREEMENT_LIST_DATA } from './my-vehicle-agreements-query';

const label = 'Hợp đồng của tôi';

/**
 * The operating agreements across vehicles (`/vehicle-agreements`), and each
 * of them under this list: for a party who cannot open the vehicle itself, the
 * trail and the way back never go through the vehicle.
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
          import('./my-vehicle-agreements-page').then(
            (m) => m.MyVehicleAgreementsPage,
          ),
      },
      {
        // The same page as `/vehicles/:vehicleId/agreements/:agreementId`,
        // linking back to this list.
        path: ':vehicleId/:agreementId',
        title: 'Hợp đồng khai thác',
        // Fallback text: the page shows the agreement type once loaded.
        data: {
          breadcrumb: 'Hợp đồng khai thác',
          [VEHICLE_AGREEMENT_LIST_DATA]: 'mine',
        },
        loadComponent: () =>
          import('./vehicle-agreement-detail-page').then(
            (m) => m.VehicleAgreementDetailPage,
          ),
      },
    ],
  },
] satisfies Routes;
