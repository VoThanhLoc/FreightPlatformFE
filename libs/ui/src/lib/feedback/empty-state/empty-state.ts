import { ChangeDetectionStrategy, Component, input } from '@angular/core';

/** "Nothing here" message. Projected content is rendered as actions. */
@Component({
  selector: 'fp-ui-empty-state',
  template: `
    <div class="state">
      <span class="state-icon" aria-hidden="true"
        ><i [class]="icon()"></i
      ></span>
      <h2 class="state-heading">{{ heading() }}</h2>
      @if (message(); as message) {
        <p class="state-message">{{ message }}</p>
      }
      <div class="state-actions"><ng-content /></div>
    </div>
  `,
  styleUrl: '../state.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class EmptyState {
  readonly heading = input.required<string>();
  readonly message = input<string>();
  /** PrimeIcons class list. */
  readonly icon = input('pi pi-inbox');
}
