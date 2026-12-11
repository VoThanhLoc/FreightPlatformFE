import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { ProgressSpinnerModule } from 'primeng/progressspinner';

@Component({
  selector: 'fp-ui-loading-state',
  imports: [ProgressSpinnerModule],
  template: `
    <div class="state" role="status" aria-live="polite">
      <p-progress-spinner
        strokeWidth="4"
        [style]="{ width: '2.5rem', height: '2.5rem' }"
        aria-hidden="true"
      />
      <p class="state-message">{{ message() }}</p>
    </div>
  `,
  styleUrl: '../state.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LoadingState {
  readonly message = input('Loading…');
}
