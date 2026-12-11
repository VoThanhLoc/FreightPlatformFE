import { ChangeDetectionStrategy, Component, input } from '@angular/core';

/**
 * Standard page frame: heading, optional description, an actions slot
 * (`<… pageActions>`) and the page body (default content).
 */
@Component({
  selector: 'fp-ui-page-container',
  template: `
    <header class="page-header">
      <div class="titles">
        <h1 class="heading">{{ heading() }}</h1>
        @if (description(); as description) {
          <p class="description">{{ description }}</p>
        }
      </div>
      <div class="actions">
        <ng-content select="[pageActions]" />
      </div>
    </header>
    <div class="body">
      <ng-content />
    </div>
  `,
  styleUrl: './page-container.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PageContainer {
  readonly heading = input.required<string>();
  readonly description = input<string>();
}
