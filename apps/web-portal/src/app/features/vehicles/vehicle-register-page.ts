import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  inject,
  Injector,
  signal,
} from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { NonNullableFormBuilder, ReactiveFormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import {
  ApiErrorDescription,
  describeApiError,
  OrganizationsApi,
  SessionUnavailableError,
  VehiclesApi,
} from '@freight-platform/api';
import { AuthSession } from '@freight-platform/auth';
import { Organization, Vehicle } from '@freight-platform/models';
import {
  ErrorState,
  FieldError,
  fieldErrorId,
  LoadingState,
  PageContainer,
  StatusSeverity,
  StatusTag,
} from '@freight-platform/ui';
import { ButtonModule } from 'primeng/button';
import { InputTextModule } from 'primeng/inputtext';
import {
  catchError,
  distinctUntilChanged,
  EMPTY,
  map,
  Observable,
  of,
  shareReplay,
  skip,
  startWith,
  Subject,
  switchMap,
} from 'rxjs';
import { ORGANIZATION_STATUS_LABELS } from '../organizations/organization-labels';
import {
  SPECIAL_VEHICLE_TYPE_LABELS,
  TRAILER_TYPE_LABELS,
  TRANSMISSION_TYPE_LABELS,
  VEHICLE_OWNERSHIP_STATE_LABELS,
  VEHICLE_OWNERSHIP_STATE_SEVERITIES,
  vehicleLabelOf,
} from './vehicle-labels';
import {
  vehicleMasterData,
  VehicleMasterDataState,
  vehicleTypeNames,
} from './vehicle-master-data';
import {
  PLATE_INPUT_MAX_LENGTH,
  REGISTRATION_ERROR_FIELDS,
  REGISTRATION_ERROR_MESSAGES,
  REGISTRATION_FIELDS,
  RegistrationErrors,
  RegistrationField,
  RegistrationValues,
  selectableBodyTypes,
  selectableVehicleTypes,
  SPECIAL_VEHICLE_TYPES,
  toRegisterVehicleRequest,
  TRAILER_TYPES,
  TRANSMISSION_TYPES,
  utcToday,
  validateRegistration,
} from './vehicle-registration';

/** Shown above the form when the API refused one or more fields. */
const FIELDS_REFUSED_MESSAGE =
  'Không đăng ký được phương tiện. Vui lòng sửa các trường được đánh dấu.';

/**
 * The request may have reached the API and the vehicle may exist: the answer
 * was lost (network) or the server failed (5xx) mid-request.
 */
const OUTCOME_UNKNOWN_MESSAGE =
  'Không xác nhận được kết quả đăng ký. Phương tiện có thể đã được đăng ký. Vui lòng kiểm tra danh sách phương tiện trước khi gửi lại.';

/** The plate is taken after an attempt with it whose outcome was unknown. */
const MAYBE_REGISTERED_MESSAGE =
  'Biển số này đã được đăng ký, có thể bởi chính lần gửi trước của bạn. Vui lòng kiểm tra danh sách phương tiện.';

const OWNERSHIP_NOTES: Readonly<Record<string, string | undefined>> = {
  PENDING_VERIFICATION:
    'Yêu cầu xác nhận quyền sở hữu đang chờ quản trị viên nền tảng xác minh. Quyền sở hữu chưa có hiệu lực cho đến khi được duyệt.',
  VERIFIED: 'Quyền sở hữu đã được xác minh.',
  NOT_VERIFIED: 'Quyền sở hữu chưa được xác minh.',
};

type OrganizationsState =
  /** Not needed yet: the owner is not an organization. */
  | { readonly kind: 'idle' }
  | { readonly kind: 'loading' }
  | { readonly kind: 'loaded'; readonly organizations: readonly Organization[] }
  | { readonly kind: 'failed'; readonly failure: ApiErrorDescription };

/**
 * Whether a failed registration may still have registered the vehicle.
 * `POST /api/vehicles` is not idempotent (the API offers no idempotency key),
 * so such a failure is never retried automatically and no Retry button is
 * offered. Definite outcomes are: any 4xx (the API refused), a request never
 * sent (`SessionUnavailableError`), and a failed token renewal started by a
 * 401 on the registration (which the API refused with that 401).
 */
export function registrationOutcomeUnknown(
  failure: ApiErrorDescription,
): boolean {
  if (failure.kind !== 'unavailable') {
    return false;
  }
  const cause = failure.cause;
  if (cause instanceof SessionUnavailableError) {
    return false;
  }
  if (cause instanceof HttpErrorResponse && cause.url) {
    return new URL(cause.url, 'http://origin').pathname.endsWith(
      '/api/vehicles',
    );
  }
  return true;
}

/**
 * Registers a vehicle (`POST /api/vehicles`) for the signed-in user or for one
 * of their organizations, with an ownership claim pending platform
 * verification.
 *
 * Who may register for an organization is the API's decision
 * (`VEHICLES.OWNERSHIP.MANAGE`, which no membership DTO exposes): every
 * organization of the caller is offered, only inactive ones are disabled
 * (the API refuses them whatever the role), and a 403 is explained. Vehicle
 * and body types come from the master data, never from the code. The active
 * organization is neither read nor changed.
 */
@Component({
  selector: 'fp-vehicle-register-page',
  imports: [
    ButtonModule,
    ErrorState,
    FieldError,
    InputTextModule,
    LoadingState,
    PageContainer,
    ReactiveFormsModule,
    RouterLink,
    StatusTag,
  ],
  templateUrl: './vehicle-register-page.html',
  styleUrl: './vehicle-register-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class VehicleRegisterPage {
  private readonly vehicles = inject(VehiclesApi);
  private readonly organizationsApi = inject(OrganizationsApi);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly form = inject(NonNullableFormBuilder).group({
    licensePlate: '',
    ownerType: '',
    ownerOrganizationId: '',
    ownershipStartDate: '',
    vehicleType: '',
    bodyType: '',
    manufacturer: '',
    model: '',
    manufactureYear: '',
    color: '',
    designGrossWeight: '',
    payloadCapacity: '',
    length: '',
    width: '',
    height: '',
    volume: '',
    hasTrailer: false,
    trailerType: '',
    trailerGrossWeight: '',
    transmissionType: '',
    specialVehicleType: '',
  });

  private readonly values = toSignal(
    this.form.valueChanges.pipe(map(() => this.form.getRawValue())),
    { initialValue: this.form.getRawValue() },
  );

  private readonly masterRetries = new Subject<void>();
  private readonly organizationRequests = new Subject<void>();

  protected readonly master = signal<VehicleMasterDataState>({
    kind: 'loading',
  });
  protected readonly organizations = signal<OrganizationsState>({
    kind: 'idle',
  });

  protected readonly submitting = signal(false);
  /** Every error is shown once a submit was attempted. */
  private readonly submitted = signal(false);
  /** The registered vehicle, as the API returned it. */
  protected readonly registered = signal<Vehicle | null>(null);
  /** A failure not tied to one field (shown above the form). */
  protected readonly failure = signal<ApiErrorDescription | null>(null);
  /** The plate to look for in the list when the outcome is unknown. */
  protected readonly checkPlate = signal<string | null>(null);
  /** Plates sent in attempts whose outcome is unknown. */
  private readonly uncertainPlates = new Set<string>();
  /** Field errors from the API, until that field is edited. */
  protected readonly serverErrors = signal<RegistrationErrors>({});

  protected readonly fieldErrorId = fieldErrorId;
  protected readonly plateMaxLength = PLATE_INPUT_MAX_LENGTH;
  protected readonly today = signal(utcToday());

  protected readonly typeOptions = computed(() => {
    const state = this.master();
    return state.kind === 'loaded' ? selectableVehicleTypes(state.data) : [];
  });
  protected readonly selectedType = computed(() =>
    this.typeOptions().find((t) => t.code === this.values().vehicleType),
  );
  protected readonly bodyOptions = computed(() => {
    const state = this.master();
    return state.kind === 'loaded'
      ? selectableBodyTypes(state.data, this.selectedType())
      : [];
  });
  /** A type is chosen and it takes no body: the body field is not used. */
  protected readonly noBody = computed(() => {
    const type = this.selectedType();
    return !!type && !type.requiresBodyType && this.bodyOptions().length === 0;
  });
  /** A type is chosen and it cannot have a trailer. */
  protected readonly trailerUnsupported = computed(
    () => this.selectedType()?.supportsTrailer === false,
  );
  protected readonly ownerIsOrganization = computed(
    () => this.values().ownerType === 'ORGANIZATION',
  );
  protected readonly hasTrailer = computed(() => this.values().hasTrailer);
  protected readonly organizationList = computed(() => {
    const state = this.organizations();
    return state.kind === 'loaded' ? state.organizations : [];
  });

  protected readonly textFields: readonly {
    field: 'manufacturer' | 'model' | 'manufactureYear' | 'color';
    label: string;
    numeric?: boolean;
  }[] = [
    { field: 'manufacturer', label: 'Hãng sản xuất' },
    { field: 'model', label: 'Mẫu xe' },
    { field: 'manufactureYear', label: 'Năm sản xuất', numeric: true },
    { field: 'color', label: 'Màu sơn' },
  ];
  protected readonly measureFields: readonly {
    field:
      | 'designGrossWeight'
      | 'payloadCapacity'
      | 'length'
      | 'width'
      | 'height'
      | 'volume';
    label: string;
    unit: string;
    required: boolean;
  }[] = [
    {
      field: 'designGrossWeight',
      label: 'Khối lượng toàn bộ thiết kế',
      unit: 'kg',
      required: true,
    },
    {
      field: 'payloadCapacity',
      label: 'Tải trọng',
      unit: 'kg',
      required: true,
    },
    { field: 'length', label: 'Chiều dài', unit: 'm', required: true },
    { field: 'width', label: 'Chiều rộng', unit: 'm', required: true },
    { field: 'height', label: 'Chiều cao', unit: 'm', required: true },
    { field: 'volume', label: 'Thể tích thùng', unit: 'm³', required: false },
  ];

  private readonly localErrors = computed((): RegistrationErrors => {
    const state = this.master();
    if (state.kind !== 'loaded') {
      return {};
    }
    const organizations = this.organizations();
    return validateRegistration(this.values(), {
      masterData: state.data,
      organizations:
        organizations.kind === 'loaded' ? organizations.organizations : [],
      today: this.today(),
    });
  });

  protected readonly trailerTypeOptions = TRAILER_TYPES.map((code) => ({
    code,
    label: TRAILER_TYPE_LABELS[code],
  }));
  protected readonly transmissionOptions = TRANSMISSION_TYPES.map((code) => ({
    code,
    label: TRANSMISSION_TYPE_LABELS[code],
  }));
  protected readonly specialOptions = SPECIAL_VEHICLE_TYPES.map((code) => ({
    code,
    label: SPECIAL_VEHICLE_TYPE_LABELS[code],
  }));
  // A code the app does not know yet is shown as it is.
  protected organizationStatusLabel(code: string): string {
    return vehicleLabelOf(ORGANIZATION_STATUS_LABELS, code);
  }
  protected ownershipLabel(code: string): string {
    return vehicleLabelOf(VEHICLE_OWNERSHIP_STATE_LABELS, code);
  }
  protected ownershipSeverity(code: string): StatusSeverity {
    const severities: Readonly<Record<string, StatusSeverity | undefined>> =
      VEHICLE_OWNERSHIP_STATE_SEVERITIES;
    return severities[code] ?? 'secondary';
  }
  protected ownershipNote(code: string): string {
    return OWNERSHIP_NOTES[code] ?? `Trạng thái xác minh sở hữu: ${code}.`;
  }
  protected readonly names = computed(() => {
    const state = this.master();
    return vehicleTypeNames(state.kind === 'loaded' ? state.data : null);
  });

  constructor() {
    const userId$ = inject(AuthSession).userChanges.pipe(
      map((user) => user?.id ?? null),
      distinctUntilChanged(),
      shareReplay({ bufferSize: 1, refCount: true }),
    );

    vehicleMasterData(this.vehicles, userId$, this.masterRetries)
      .pipe(takeUntilDestroyed())
      .subscribe((state) => this.master.set(state));

    // The caller's organizations, loaded the first time the owner is set to
    // an organization (and on Retry); a new user starts over.
    userId$
      .pipe(
        switchMap((userId) =>
          userId
            ? this.organizationRequests.pipe(
                switchMap(() =>
                  this.organizationsApi.listAllMine().pipe(
                    map((organizations): OrganizationsState => ({
                      kind: 'loaded',
                      organizations,
                    })),
                    catchError((cause: unknown) => {
                      const failure = describeApiError(cause);
                      return failure.kind === 'session-changed' ||
                        failure.kind === 'unauthenticated'
                        ? EMPTY
                        : of<OrganizationsState>({ kind: 'failed', failure });
                    }),
                    startWith<OrganizationsState>({ kind: 'loading' }),
                  ),
                ),
                startWith<OrganizationsState>({ kind: 'idle' }),
              )
            : of<OrganizationsState>({ kind: 'idle' }),
        ),
        takeUntilDestroyed(),
      )
      .subscribe((state) => this.organizations.set(state));

    const controls = this.form.controls;
    controls.ownerType.valueChanges
      .pipe(takeUntilDestroyed())
      .subscribe((ownerType) => {
        if (ownerType === 'ORGANIZATION') {
          if (this.organizations().kind === 'idle') {
            this.organizationRequests.next();
          }
        } else if (controls.ownerOrganizationId.value) {
          controls.ownerOrganizationId.setValue('');
        }
      });

    // Dependent fields follow the vehicle type and the trailer box.
    controls.vehicleType.valueChanges
      .pipe(takeUntilDestroyed())
      .subscribe((code) => {
        // The form-level value is not updated yet: use the new code.
        const state = this.master();
        const type = this.typeOptions().find((t) => t.code === code);
        const bodies =
          state.kind === 'loaded' ? selectableBodyTypes(state.data, type) : [];
        if (
          controls.bodyType.value &&
          !bodies.some((b) => b.code === controls.bodyType.value)
        ) {
          controls.bodyType.setValue('');
        }
        if (type?.supportsTrailer === false && controls.hasTrailer.value) {
          controls.hasTrailer.setValue(false);
        }
      });
    controls.hasTrailer.valueChanges
      .pipe(takeUntilDestroyed())
      .subscribe((hasTrailer) => {
        if (!hasTrailer) {
          controls.trailerType.setValue('');
          controls.trailerGrossWeight.setValue('');
        }
      });

    for (const field of REGISTRATION_FIELDS) {
      // Typed loosely: the controls hold strings and one boolean.
      (controls[field].valueChanges as Observable<unknown>)
        .pipe(takeUntilDestroyed())
        .subscribe(() => {
          if (this.serverErrors()[field]) {
            const rest = { ...this.serverErrors() };
            delete rest[field];
            this.serverErrors.set(rest);
          }
        });
    }

    // Another user signed in (or out) in this tab: what was typed here is not
    // theirs, and an answer still on its way is dropped by the API layer.
    userId$.pipe(skip(1), takeUntilDestroyed()).subscribe(() => this.reset());
  }

  /** Id of an input, for labels and tests. */
  protected inputId(field: RegistrationField): string {
    return `fp-veh-${field}`;
  }

  /** The message under a field: a local check once touched, else the API's. */
  protected errorFor(field: RegistrationField): string | null {
    const local = this.localErrors()[field];
    if (local && (this.submitted() || this.form.controls[field].touched)) {
      return local;
    }
    return this.serverErrors()[field] ?? null;
  }

  protected describedBy(field: RegistrationField, hint = false): string | null {
    const ids = [
      hint ? `${this.inputId(field)}-hint` : null,
      this.errorFor(field) ? fieldErrorId(this.inputId(field)) : null,
    ].filter(Boolean);
    return ids.length ? ids.join(' ') : null;
  }

  protected retryMasterData(): void {
    if (this.master().kind === 'failed') {
      this.masterRetries.next();
    }
  }

  protected retryOrganizations(): void {
    if (this.organizations().kind === 'failed') {
      this.organizationRequests.next();
    }
  }

  protected submit(): void {
    if (
      this.submitting() ||
      this.registered() ||
      this.master().kind !== 'loaded'
    ) {
      return;
    }
    this.failure.set(null);
    this.checkPlate.set(null);
    this.today.set(utcToday());
    this.submitted.set(true);
    this.form.markAllAsTouched();
    if (Object.keys(this.localErrors()).length) {
      this.focusFirstError();
      return;
    }

    const values: RegistrationValues = this.form.getRawValue();
    const request = toRegisterVehicleRequest(values);
    this.submitting.set(true);
    this.vehicles
      .register(request)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (vehicle) => {
          this.submitting.set(false);
          this.registered.set(vehicle);
          afterNextRender(
            () =>
              this.host.nativeElement
                .querySelector<HTMLElement>('.result h2')
                ?.focus(),
            { injector: this.injector },
          );
        },
        error: (cause: unknown) => {
          this.submitting.set(false);
          this.showFailure(
            describeApiError(cause, { messages: REGISTRATION_ERROR_MESSAGES }),
            request.licensePlate,
          );
        },
      });
  }

  /** After a registration: an empty form for the next vehicle. */
  protected registerAnother(): void {
    this.reset();
    afterNextRender(
      () =>
        this.host.nativeElement
          .querySelector<HTMLElement>(`#${this.inputId('licensePlate')}`)
          ?.focus(),
      { injector: this.injector },
    );
  }

  private showFailure(failure: ApiErrorDescription, plate: string): void {
    if (failure.kind === 'session-changed') {
      return; // The form was reset for the new user.
    }
    if (registrationOutcomeUnknown(failure)) {
      this.uncertainPlates.add(plate);
      this.checkPlate.set(plate);
      this.showAlert({
        ...failure,
        message: OUTCOME_UNKNOWN_MESSAGE,
        retryable: false,
      });
      return;
    }

    const fieldErrors: Partial<Record<RegistrationField, string>> = {};
    for (const field of REGISTRATION_FIELDS) {
      const message = failure.fieldErrors[field];
      if (message) {
        fieldErrors[field] = message;
      }
    }
    const code = failure.error.errorCode;
    const codeField = code ? REGISTRATION_ERROR_FIELDS[code] : undefined;
    if (codeField) {
      fieldErrors[codeField] = failure.message;
    }
    if (
      code === 'Vehicle.LicensePlateInUse' &&
      this.uncertainPlates.has(plate)
    ) {
      fieldErrors.licensePlate = MAYBE_REGISTERED_MESSAGE;
      this.checkPlate.set(plate);
    }
    // Only fields on screen can show a message.
    for (const field of Object.keys(fieldErrors) as RegistrationField[]) {
      if (!this.isShown(field)) {
        delete fieldErrors[field];
      }
    }

    if (Object.keys(fieldErrors).length) {
      this.serverErrors.set(fieldErrors);
      // A refused owner is explained in full; other refusals point at fields.
      this.failure.set(
        failure.kind === 'forbidden'
          ? failure
          : { ...failure, message: FIELDS_REFUSED_MESSAGE },
      );
      this.focusFirstError();
      return;
    }
    // e.g. a 403 for the caller themself, a 422 or 400 without a field, or a
    // request never sent: a message, and Retry where it is safe.
    this.showAlert(failure);
  }

  private isShown(field: RegistrationField): boolean {
    switch (field) {
      case 'ownerOrganizationId':
        return this.ownerIsOrganization();
      case 'bodyType':
        return !this.noBody();
      case 'trailerType':
      case 'trailerGrossWeight':
        return this.hasTrailer();
      default:
        return true;
    }
  }

  /** The alert is announced and scrolled into view; focus stays put. */
  private showAlert(failure: ApiErrorDescription): void {
    this.failure.set(failure);
    afterNextRender(
      () =>
        this.host.nativeElement
          .querySelector('.alert')
          ?.scrollIntoView?.({ block: 'nearest' }),
      { injector: this.injector },
    );
  }

  private reset(): void {
    this.form.reset();
    this.uncertainPlates.clear();
    this.checkPlate.set(null);
    this.serverErrors.set({});
    this.failure.set(null);
    this.submitting.set(false);
    this.submitted.set(false);
    this.registered.set(null);
  }

  /** Moves focus to the first field in error, once it is rendered. */
  private focusFirstError(): void {
    afterNextRender(
      () => {
        const field = REGISTRATION_FIELDS.find((name) => this.errorFor(name));
        if (field) {
          const id = this.inputId(field);
          this.host.nativeElement
            .querySelector<HTMLElement>(`#${id}, #${id}-USER`)
            ?.focus();
        }
      },
      { injector: this.injector },
    );
  }
}
