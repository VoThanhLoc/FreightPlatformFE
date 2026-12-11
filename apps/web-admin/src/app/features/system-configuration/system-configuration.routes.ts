import { Routes } from '@angular/router';
import { FeaturePlaceholderPage } from '@freight-platform/ui';

// Placeholder until the System Configuration feature is implemented.
const label = 'System Configuration';

export default [
  {
    path: '',
    title: label,
    data: { breadcrumb: label, heading: label },
    component: FeaturePlaceholderPage,
  },
] satisfies Routes;
