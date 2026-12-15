import { NavSection } from '@freight-platform/ui';

/** Sidebar navigation of the portal application. */
export const PORTAL_NAVIGATION: readonly NavSection[] = [
  {
    items: [
      { label: 'Dashboard', route: '/dashboard', icon: 'pi pi-th-large' },
    ],
  },
  {
    label: 'Network',
    items: [
      {
        label: 'Organizations',
        route: '/organizations',
        icon: 'pi pi-building',
      },
      { label: 'Vehicles', route: '/vehicles', icon: 'pi pi-truck' },
      {
        label: 'My Agreements',
        route: '/vehicle-agreements',
        icon: 'pi pi-file',
      },
      { label: 'Drivers', route: '/drivers', icon: 'pi pi-id-card' },
    ],
  },
  {
    label: 'Operations',
    items: [
      { label: 'Shipments', route: '/shipments', icon: 'pi pi-box' },
      { label: 'Quotations', route: '/quotations', icon: 'pi pi-file-edit' },
      { label: 'Contracts', route: '/contracts', icon: 'pi pi-file-check' },
      { label: 'Tracking', route: '/tracking', icon: 'pi pi-map-marker' },
    ],
  },
];
