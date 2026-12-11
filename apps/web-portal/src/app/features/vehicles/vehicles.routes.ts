import { Routes } from '@angular/router';
import { FeaturePlaceholderPage } from '@freight-platform/ui';

// Placeholder until the Vehicles feature is implemented.
const label = 'Vehicles';

export default [
  {
    path: '',
    title: label,
    data: { breadcrumb: label, heading: label },
    component: FeaturePlaceholderPage,
  },
] satisfies Routes;
