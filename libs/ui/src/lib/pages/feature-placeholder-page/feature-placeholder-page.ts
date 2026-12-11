import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { EmptyState } from '../../feedback/empty-state/empty-state';
import { PageContainer } from '../../page/page-container/page-container';

/**
 * Temporary routed page for navigation entries whose feature is not built yet.
 * `heading` / `description` are bound from route `data`
 * (requires `withComponentInputBinding()`).
 */
@Component({
  selector: 'fp-ui-feature-placeholder-page',
  imports: [EmptyState, PageContainer],
  template: `
    <fp-ui-page-container [heading]="heading()" [description]="description()">
      <fp-ui-empty-state
        icon="pi pi-wrench"
        heading="Not available yet"
        message="This section is planned but has not been implemented yet."
      />
    </fp-ui-page-container>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FeaturePlaceholderPage {
  readonly heading = input.required<string>();
  readonly description = input<string>();
}
