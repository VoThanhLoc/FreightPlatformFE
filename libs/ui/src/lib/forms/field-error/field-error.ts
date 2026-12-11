import { ChangeDetectionStrategy, Component, input } from '@angular/core';

/** Id of the error element of the input `fieldId`, for its `aria-describedby`. */
export function fieldErrorId(fieldId: string): string {
  return `${fieldId}-error`;
}

/**
 * Validation message under a form input. Renders nothing while `message` is
 * empty. Pair it with the input:
 *
 * ```html
 * <input id="org-name" [attr.aria-invalid]="!!nameError()"
 *        [attr.aria-describedby]="nameError() ? fieldErrorId('org-name') : null" />
 * <fp-ui-field-error fieldId="org-name" [message]="nameError()" />
 * ```
 *
 * The input gets a red border from the shared styles (`[aria-invalid='true']`).
 */
@Component({
  selector: 'fp-ui-field-error',
  template: `
    @if (message(); as message) {
      <small class="field-error" [id]="errorId()">
        <i class="pi pi-exclamation-circle" aria-hidden="true"></i>
        {{ message }}
      </small>
    }
  `,
  styleUrl: './field-error.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FieldError {
  /** Id of the input this message belongs to. */
  readonly fieldId = input.required<string>();
  readonly message = input<string | null | undefined>(null);

  protected errorId(): string {
    return fieldErrorId(this.fieldId());
  }
}
