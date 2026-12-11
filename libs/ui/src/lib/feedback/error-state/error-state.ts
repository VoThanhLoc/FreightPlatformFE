import {
  ChangeDetectionStrategy,
  Component,
  input,
  output,
} from '@angular/core';
import { ButtonModule } from 'primeng/button';

/** Error message with an optional retry action. */
@Component({
  selector: 'fp-ui-error-state',
  imports: [ButtonModule],
  template: `
    <div class="state error" role="alert">
      <span class="state-icon" aria-hidden="true">
        <i class="pi pi-exclamation-triangle"></i>
      </span>
      <h2 class="state-heading">{{ heading() }}</h2>
      @if (message(); as message) {
        <p class="state-message">{{ message }}</p>
      }
      <div class="state-actions">
        @if (retryLabel(); as retryLabel) {
          <button
            pButton
            type="button"
            [outlined]="true"
            (click)="retry.emit()"
          >
            <i class="pi pi-refresh" pButtonIcon aria-hidden="true"></i>
            <span pButtonLabel>{{ retryLabel }}</span>
          </button>
        }
        <ng-content />
      </div>
    </div>
  `,
  styleUrls: ['../state.scss', './error-state.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ErrorState {
  readonly heading = input('Something went wrong');
  readonly message = input<string>();
  /** Label of the retry button. Set to `null` to hide the button. */
  readonly retryLabel = input<string | null>('Try again');

  readonly retry = output<void>();
}
