import {
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
  model,
} from '@angular/core';
import { VehicleAgreementType } from '@freight-platform/models';
import { FieldError } from '@freight-platform/ui';
import {
  agreementNeedsOperator,
  VEHICLE_OPERATOR_ERROR_MESSAGES,
  vehicleOperatorError,
  VehicleOperatorSelection,
  VehiclePartyRef,
} from './vehicle-agreement-operator';
import { VehicleOperatorPicker } from './vehicle-operator-picker';

/**
 * The operator part of an agreement form, by agreement type:
 * `OWNER_OPERATED` shows only a note (the owner operates the vehicle and the
 * request carries no operator fields); every other type shows the
 * {@link VehicleOperatorPicker} and, once `showErrors` is set (the form was
 * submitted), why the chosen operator cannot be sent.
 *
 * A selection made for another type is kept while `OWNER_OPERATED` is
 * chosen, so switching back does not lose it; it is never sent with
 * `OWNER_OPERATED` (`toCreateVehicleAgreementRequest`).
 */
@Component({
  selector: 'fp-vehicle-agreement-operator-field',
  imports: [FieldError, VehicleOperatorPicker],
  template: `
    <section class="operator" aria-labelledby="fp-agreement-operator-heading">
      <h3 id="fp-agreement-operator-heading">Bên khai thác</h3>
      @if (needsOperator()) {
        <fp-vehicle-operator-picker
          [vehicleId]="vehicleId()"
          [owner]="owner()"
          [(selection)]="selection"
        />
        <fp-ui-field-error
          fieldId="fp-agreement-operator"
          [message]="errorMessage()"
        />
      } @else {
        <p class="owner-operated" data-owner-operated>
          Chủ sở hữu hiện tại tự khai thác phương tiện: không cần chọn bên khai
          thác.
        </p>
      }
    </section>
  `,
  styles: `
    :host {
      display: block;
    }
    h3 {
      margin: 0 0 var(--fp-space-3);
      font-size: var(--fp-font-size-base);
      font-weight: var(--fp-font-weight-semibold);
    }
    .owner-operated {
      margin: 0;
      color: var(--fp-color-text-muted);
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class VehicleAgreementOperatorField {
  readonly agreementType = input.required<VehicleAgreementType>();
  readonly vehicleId = input.required<string>();
  /** The vehicle's current verified owner, when known. */
  readonly owner = input<VehiclePartyRef | null>(null);
  /** Show the operator's problem (after a submit attempt). */
  readonly showErrors = input(false);
  readonly selection = model<VehicleOperatorSelection | null>(null);

  protected readonly needsOperator = computed(() =>
    agreementNeedsOperator(this.agreementType()),
  );
  /** Why the operator cannot be sent, or `null`. */
  readonly error = computed(() =>
    vehicleOperatorError(this.agreementType(), this.selection(), this.owner()),
  );
  protected readonly errorMessage = computed(() => {
    const error = this.error();
    return this.showErrors() && error
      ? VEHICLE_OPERATOR_ERROR_MESSAGES[error]
      : null;
  });
}
