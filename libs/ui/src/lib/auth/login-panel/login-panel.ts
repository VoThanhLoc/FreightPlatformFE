import {
  ChangeDetectionStrategy,
  Component,
  effect,
  inject,
  input,
  output,
} from '@angular/core';
import {
  NonNullableFormBuilder,
  ReactiveFormsModule,
  Validators,
} from '@angular/forms';
import { ButtonModule } from 'primeng/button';
import { InputTextModule } from 'primeng/inputtext';

export interface LoginCredentials {
  readonly identifier: string;
  readonly password: string;
}

/**
 * Full-page sign-in form. Presentation only: the application performs the
 * sign-in and passes back `busy`, `error` and `notice`.
 * Field limits follow the API's `LoginRequest` (identifier 254, password 128).
 * The password is cleared whenever an error is shown and is never kept elsewhere.
 * Content projected into the panel is shown under the notice and error, for
 * actions such as "Try again" or "Sign out".
 */
@Component({
  selector: 'fp-ui-login-panel',
  imports: [ButtonModule, InputTextModule, ReactiveFormsModule],
  templateUrl: './login-panel.html',
  styleUrl: './login-panel.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LoginPanel {
  readonly productName = input.required<string>();
  readonly productLabel = input<string | null>(null);
  readonly busy = input(false);
  /** Error from the last attempt (shown as an alert). */
  readonly error = input<string | null>(null);
  /** Information shown above the form, e.g. "Your session has expired". */
  readonly notice = input<string | null>(null);

  readonly submitted = output<LoginCredentials>();

  protected readonly form = inject(NonNullableFormBuilder).group({
    identifier: ['', [Validators.required, Validators.maxLength(254)]],
    password: ['', [Validators.required, Validators.maxLength(128)]],
  });

  constructor() {
    effect(() => {
      if (this.error()) {
        this.form.controls.password.reset();
      }
    });
  }

  protected invalid(control: 'identifier' | 'password'): boolean {
    const field = this.form.controls[control];
    return field.invalid && field.touched;
  }

  protected submit(): void {
    if (this.busy()) {
      return;
    }
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }
    const { identifier, password } = this.form.getRawValue();
    this.submitted.emit({ identifier: identifier.trim(), password });
  }
}
