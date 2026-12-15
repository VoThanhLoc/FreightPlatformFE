import { NavSection } from '@freight-platform/ui';

/** Sidebar navigation of the admin application. */
export const ADMIN_NAVIGATION: readonly NavSection[] = [
  {
    items: [
      { label: 'Dashboard', route: '/dashboard', icon: 'pi pi-th-large' },
    ],
  },
  {
    label: 'Management',
    items: [
      {
        label: 'Organizations',
        route: '/organizations',
        icon: 'pi pi-building',
      },
      { label: 'Users', route: '/users', icon: 'pi pi-users' },
    ],
  },
  {
    label: 'Verification',
    items: [
      {
        label: 'Agreement Verification',
        route: '/agreement-verifications',
        icon: 'pi pi-file-check',
      },
    ],
  },
  {
    label: 'Platform',
    items: [
      {
        label: 'System Configuration',
        route: '/system-configuration',
        icon: 'pi pi-cog',
      },
      {
        label: 'Platform Fees',
        route: '/platform-fees',
        icon: 'pi pi-percentage',
      },
      { label: 'Audit Logs', route: '/audit-logs', icon: 'pi pi-history' },
    ],
  },
];
