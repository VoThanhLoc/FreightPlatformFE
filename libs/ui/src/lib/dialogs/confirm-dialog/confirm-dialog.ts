import {
  ChangeDetectionStrategy,
  Component,
  input,
  model,
  output,
} from '@angular/core';
import { ButtonModule } from 'primeng/button';
import { Dialog } from 'primeng/dialog';

/**
 * Modal confirmation for an action, typically a destructive one. The page owns
 * the action: on `confirmed` it runs it, sets `busy` meanwhile, and closes the
 * dialog (`open = false`) when done, or keeps it open to show a failure in the
 * projected content.
 *
 * ```html
 * <fp-ui-confirm-dialog [(open)]="confirmRemove" heading="Remove member?"
 *   [message]="…" confirmLabel="Remove" [danger]="true" [busy]="removing()"
 *   (confirmed)="remove()" />
 * ```
 *
 * Keyboard: focus moves into the dialog (Cancel comes first, so Enter never
 * confirms by accident), Tab stays inside it, Escape cancels. While `busy`,
 * the dialog cannot be dismissed.
 */
@Component({
  selector: 'fp-ui-confirm-dialog',
  imports: [ButtonModule, Dialog],
  template: `
    <p-dialog
      [visible]="open()"
      (visibleChange)="onVisibleChange($event)"
      [header]="heading()"
      [modal]="true"
      [closable]="false"
      [draggable]="false"
      [resizable]="false"
      [focusOnShow]="true"
      [focusTrap]="true"
      [role]="'alertdialog'"
      [style]="{ width: '28rem' }"
      [breakpoints]="{ '640px': '92vw' }"
    >
      @if (message(); as message) {
        <p class="message">{{ message }}</p>
      }
      <ng-content />
      <ng-template #footer>
        <button
          pButton
          type="button"
          class="cancel"
          [text]="true"
          severity="secondary"
          [disabled]="busy()"
          (click)="cancel()"
        >
          <span pButtonLabel>{{ cancelLabel() }}</span>
        </button>
        <button
          pButton
          type="button"
          class="confirm"
          [severity]="danger() ? 'danger' : 'primary'"
          [loading]="busy()"
          [disabled]="busy()"
          (click)="confirmed.emit()"
        >
          <span pButtonLabel>{{ confirmLabel() }}</span>
        </button>
      </ng-template>
    </p-dialog>
  `,
  styles: `
    .message {
      margin: 0;
      color: var(--fp-color-text);
    }
  `,
  // PrimeNG only listens for Escape on closable dialogs (with an × button that
  // would come first in the focus order). Focus is trapped inside the dialog,
  // so Escape always bubbles through this host.
  host: { '(keydown.escape)': 'cancel()' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ConfirmDialog {
  /** Whether the dialog is shown (two-way: `[(open)]`). */
  readonly open = model(false);
  readonly heading = input.required<string>();
  readonly message = input<string | null>(null);
  readonly confirmLabel = input('Confirm');
  readonly cancelLabel = input('Cancel');
  /** Styles the confirm button as destructive. */
  readonly danger = input(false);
  /** The confirmed action is running: buttons are disabled and the dialog stays open. */
  readonly busy = input(false);

  readonly confirmed = output<void>();
  readonly cancelled = output<void>();

  protected cancel(): void {
    if (this.busy()) {
      return;
    }
    this.open.set(false);
    this.cancelled.emit();
  }

  protected onVisibleChange(visible: boolean): void {
    if (!visible) {
      this.cancel();
    }
  }
}
