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
import { Location } from '@angular/common';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NonNullableFormBuilder, ReactiveFormsModule } from '@angular/forms';
import {
  ActivatedRoute,
  convertToParamMap,
  Router,
  RouterLink,
} from '@angular/router';
import {
  ApiErrorDescription,
  describeApiError,
  SessionUnavailableError,
  VehiclesApi,
} from '@freight-platform/api';
import { AuthSession } from '@freight-platform/auth';
import { Vehicle, VehiclePermissions } from '@freight-platform/models';
import { vehicleAllows } from '@freight-platform/permissions';
import {
  bindBreadcrumbLabel,
  EmptyState,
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
  combineLatest,
  distinctUntilChanged,
  EMPTY,
  map,
  Observable,
  of,
  shareReplay,
  startWith,
  Subject,
  switchMap,
  tap,
} from 'rxjs';
import {
  SPECIAL_VEHICLE_TYPE_LABELS,
  TRAILER_TYPE_LABELS,
  TRANSMISSION_TYPE_LABELS,
  VEHICLE_STATUS_LABELS,
  VEHICLE_STATUS_SEVERITIES,
  vehicleLabelOf,
} from './vehicle-labels';
import {
  parseVehicleListQuery,
  VEHICLE_LIST_QUERY_STATE,
  vehicleListQueryParams,
} from './vehicle-list-query';
import {
  vehicleMasterData,
  VehicleMasterDataState,
  vehicleTypeNames,
} from './vehicle-master-data';
import { VehicleSavedNotice } from './vehicle-saved-notice';
import {
  CurrentClassification,
  sameSpecification,
  selectableBodyTypes,
  selectableVehicleTypes,
  SPECIAL_VEHICLE_TYPES,
  SPECIFICATION_ERROR_FIELDS,
  SPECIFICATION_ERROR_MESSAGES,
  SPECIFICATION_FIELDS,
  SpecificationErrors,
  SpecificationField,
  specificationValuesOf,
  toSpecificationRequest,
  TRAILER_TYPES,
  TRANSMISSION_TYPES,
  utcToday,
  validateSpecification,
} from './vehicle-specification';

export const VEHICLE_EDIT_HEADING = 'Chỉnh sửa phương tiện';

/** The API routes `{vehicleId:guid}`: anything else can never be a vehicle. */
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const FIELDS_REFUSED_MESSAGE =
  'Không lưu được thay đổi. Vui lòng sửa các trường được đánh dấu.';
/** 409: the vehicle changed while the API was saving. */
const CONFLICT_MESSAGE =
  'Phương tiện đã bị thay đổi trong lúc lưu. Vui lòng tải lại thông tin mới nhất trước khi chỉnh sửa tiếp.';
/** Network failure or 5xx: the update may have been applied. */
const OUTCOME_UNKNOWN_MESSAGE =
  'Không xác nhận được kết quả lưu. Thay đổi có thể đã được lưu. Vui lòng tải lại thông tin phương tiện để kiểm tra trước khi lưu lại.';

/** Messages of the `errorCode`s of `PUT /api/vehicles/{id}`. */
export const VEHICLE_UPDATE_ERROR_MESSAGES: Readonly<Record<string, string>> = {
  ...SPECIFICATION_ERROR_MESSAGES,
  'Vehicle.Forbidden':
    'Bạn không có quyền chỉnh sửa phương tiện này. Thay đổi chưa được lưu.',
  'Vehicle.Decommissioned':
    'Phương tiện đã ngừng sử dụng vĩnh viễn nên không thể chỉnh sửa.',
  'Vehicle.PartyNotActive':
    'Bên quản lý phương tiện hiện không hoạt động nên không thể chỉnh sửa phương tiện.',
};

/** Why the vehicle cannot be edited here; it stays viewable on its page. */
type BlockedReason = 'forbidden' | 'decommissioned' | 'party-not-active';

const BLOCKED_TEXT: Readonly<
  Record<BlockedReason, { heading: string; message: string }>
> = {
  forbidden: {
    heading: 'Bạn không có quyền chỉnh sửa phương tiện này',
    message:
      'Chỉ người có quyền quản lý phương tiện mới chỉnh sửa được thông số xe. Thay đổi chưa được lưu.',
  },
  decommissioned: {
    heading: 'Không thể chỉnh sửa phương tiện này',
    message:
      'Phương tiện đã ngừng sử dụng vĩnh viễn nên không thể chỉnh sửa. Bạn vẫn xem được thông tin phương tiện.',
  },
  'party-not-active': {
    heading: 'Không thể chỉnh sửa phương tiện này',
    message:
      'Bên quản lý phương tiện hiện không hoạt động nên không thể chỉnh sửa. Bạn vẫn xem được thông tin phương tiện.',
  },
};

type EditState =
  /** Nobody is signed in (e.g. while sign-out finishes): nothing is shown. */
  | { readonly kind: 'signed-out' }
  | { readonly kind: 'loading' }
  | { readonly kind: 'editable'; readonly vehicle: Vehicle }
  | {
      readonly kind: 'blocked';
      readonly vehicle: Vehicle;
      readonly reason: BlockedReason;
    }
  /** 404 (or an id that is not a GUID): no such vehicle, or no relation. */
  | { readonly kind: 'not-found' }
  /** 403 on reading: related, but without the permission to read it. */
  | { readonly kind: 'forbidden' }
  | { readonly kind: 'failed'; readonly failure: ApiErrorDescription };

/**
 * Whether a failed update may still have been applied: the answer was lost
 * (network) or the server failed (5xx) mid-request. It is never resent
 * automatically (every successful PUT writes an audit entry); the user
 * reloads the vehicle first. Definite outcomes: any 4xx, a request never sent
 * (`SessionUnavailableError`), and a failed token renewal that a 401 on the
 * update started (the update itself was refused with that 401).
 */
export function vehicleUpdateOutcomeUnknown(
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
    const path = new URL(cause.url, 'http://origin').pathname;
    return /\/api\/vehicles\/[^/]+$/.test(path);
  }
  return true;
}

/**
 * Whether the vehicle, as the API returned it, may be edited by the caller:
 * from its own `permissions` (never from the relation or a role) and its
 * status. The API still decides on every request.
 */
export function vehicleEditBlockedReason(
  vehicle: Vehicle,
): BlockedReason | null {
  if (!vehicleAllows(vehicle, VehiclePermissions.VehicleManage)) {
    return 'forbidden';
  }
  return vehicle.status === 'DECOMMISSIONED' ? 'decommissioned' : null;
}

/**
 * Edits a vehicle's technical description (`PUT /api/vehicles/{id}` with
 * `{ specification }`, a full replacement of the 17 specification fields).
 * Plate, code, owner, statuses and dates are shown, never sent.
 *
 * The latest vehicle is loaded first and decides, from its own `permissions`
 * and status, whether editing is offered; the API stays the authority. An
 * inactive vehicle or body type the vehicle already has is kept and offered
 * (the API accepts it unchanged), but never offered for a new choice. Saving
 * is offered only when a value differs from the loaded vehicle; the API's
 * answer becomes the new baseline and the detail page is opened, which reads
 * the vehicle and the caller's permissions again.
 *
 * The API has no version or ETag: the last write wins, and a stale edit
 * cannot always be detected. After a 409 or an uncertain outcome the vehicle
 * must be reloaded before saving again.
 */
@Component({
  selector: 'fp-vehicle-edit-page',
  imports: [
    ButtonModule,
    EmptyState,
    ErrorState,
    FieldError,
    InputTextModule,
    LoadingState,
    PageContainer,
    ReactiveFormsModule,
    RouterLink,
    StatusTag,
  ],
  templateUrl: './vehicle-edit-page.html',
  styleUrl: './vehicle-edit-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class VehicleEditPage {
  private readonly api = inject(VehiclesApi);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly savedNotice = inject(VehicleSavedNotice);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly heading = VEHICLE_EDIT_HEADING;

  protected readonly form = inject(NonNullableFormBuilder).group({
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
  /** The form's values, also set when the form is filled without events. */
  private readonly values = signal(this.form.getRawValue());

  protected readonly state = signal<EditState>({ kind: 'loading' });
  protected readonly master = signal<VehicleMasterDataState>({
    kind: 'loading',
  });
  protected readonly vehicleId = signal('');
  protected readonly submitting = signal(false);
  /** Every error is shown once a save was attempted. */
  private readonly submitted = signal(false);
  /** After a 409 or an uncertain outcome: reload before saving again. */
  protected readonly needsReload = signal(false);
  /** A failure not tied to one field (shown above the form). */
  protected readonly failure = signal<ApiErrorDescription | null>(null);
  /** Field errors from the API, until that field is edited. */
  protected readonly serverErrors = signal<SpecificationErrors>({});
  protected readonly today = signal(utcToday());
  protected readonly fieldErrorId = fieldErrorId;

  private readonly retries = new Subject<void>();
  private readonly masterRetries = new Subject<void>();
  /** Bumped on every (re)load: a save in flight for an older one is dropped. */
  private loads = 0;

  /**
   * The list the detail page was opened from (navigation state), passed on to
   * the detail page so its "back to the list" keeps the filters.
   */
  protected readonly listState = {
    [VEHICLE_LIST_QUERY_STATE]: vehicleListQueryParams(
      parseVehicleListQuery(
        convertToParamMap(
          (
            (inject(Router).currentNavigation()?.extras.state ??
              inject(Location).getState()) as Record<string, unknown> | null
          )?.[VEHICLE_LIST_QUERY_STATE] ?? {},
        ),
      ),
    ),
  };

  protected readonly detailLink = computed(() => [
    '/vehicles',
    this.vehicleId(),
  ]);
  /** The vehicle shown (editable or not). */
  protected readonly vehicle = computed(() => {
    const state = this.state();
    return state.kind === 'editable' || state.kind === 'blocked'
      ? state.vehicle
      : null;
  });
  protected readonly loadFailure = computed(() => {
    const state = this.state();
    return state.kind === 'failed' ? state.failure : null;
  });
  protected readonly blocked = computed(() => {
    const state = this.state();
    return state.kind === 'blocked' ? BLOCKED_TEXT[state.reason] : null;
  });
  protected readonly masterFailure = computed(() => {
    const state = this.master();
    return state.kind === 'failed' ? state.failure : null;
  });

  /** The vehicle's classification: its inactive types may be kept. */
  private readonly current = computed((): CurrentClassification | null => {
    const vehicle = this.vehicle();
    return vehicle
      ? { vehicleType: vehicle.vehicleType, bodyType: vehicle.bodyType }
      : null;
  });
  protected readonly typeOptions = computed(() => {
    const state = this.master();
    return state.kind === 'loaded'
      ? selectableVehicleTypes(state.data, this.current())
      : [];
  });
  protected readonly selectedType = computed(() =>
    this.typeOptions().find((t) => t.code === this.values().vehicleType),
  );
  protected readonly bodyOptions = computed(() => {
    const state = this.master();
    return state.kind === 'loaded'
      ? selectableBodyTypes(state.data, this.selectedType(), this.current())
      : [];
  });
  /** A type is chosen and it takes no body: the body field is not used. */
  protected readonly noBody = computed(() => {
    const type = this.selectedType();
    return (
      !!type &&
      !type.requiresBodyType &&
      this.bodyOptions().length === 0 &&
      !this.values().bodyType
    );
  });
  protected readonly trailerUnsupported = computed(
    () =>
      this.selectedType()?.supportsTrailer === false &&
      !this.values().hasTrailer,
  );
  protected readonly hasTrailer = computed(() => this.values().hasTrailer);
  private readonly names = computed(() => {
    const state = this.master();
    return vehicleTypeNames(state.kind === 'loaded' ? state.data : null);
  });
  /**
   * The vehicle's own type or body when it can no longer be chosen (not in
   * the master data, or a body the type no longer accepts): still shown as
   * selected, never silently replaced; the check under the field explains.
   */
  protected readonly unlistedType = computed(() => {
    const code = this.values().vehicleType;
    return code && !this.typeOptions().some((t) => t.code === code)
      ? { code, label: `${this.names().vehicleType(code)} (không còn hợp lệ)` }
      : null;
  });
  protected readonly unlistedBody = computed(() => {
    const code = this.values().bodyType;
    return code && !this.bodyOptions().some((b) => b.code === code)
      ? { code, label: `${this.names().bodyType(code)} (không còn hợp lệ)` }
      : null;
  });

  private readonly localErrors = computed((): SpecificationErrors => {
    const state = this.master();
    return state.kind === 'loaded'
      ? validateSpecification(this.values(), {
          masterData: state.data,
          today: this.today(),
          current: this.current(),
        })
      : {};
  });

  /**
   * True when every field stores what the vehicle already has: saving would
   * change nothing (but still write an audit entry). An invalid value counts
   * as a change, so Save shows what is wrong.
   */
  protected readonly unchanged = computed(() => {
    const state = this.state();
    if (
      state.kind !== 'editable' ||
      Object.keys(this.localErrors()).length > 0
    ) {
      return false;
    }
    return sameSpecification(
      toSpecificationRequest(this.values()),
      toSpecificationRequest(specificationValuesOf(state.vehicle)),
    );
  });

  protected readonly saveBlocked = computed(
    () => this.submitting() || this.unchanged() || this.needsReload(),
  );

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

  constructor() {
    // The vehicle's breadcrumb item (the parent route) shows the plate.
    bindBreadcrumbLabel(
      () => this.vehicle()?.licensePlate,
      this.route.parent ?? this.route,
    );

    this.form.valueChanges
      .pipe(takeUntilDestroyed())
      .subscribe(() => this.values.set(this.form.getRawValue()));
    for (const field of SPECIFICATION_FIELDS) {
      // Typed loosely: the controls hold strings and one boolean.
      (this.form.controls[field].valueChanges as Observable<unknown>)
        .pipe(takeUntilDestroyed())
        .subscribe(() => {
          if (this.serverErrors()[field]) {
            const rest = { ...this.serverErrors() };
            delete rest[field];
            this.serverErrors.set(rest);
          }
        });
    }

    // Dependent fields follow the user's choices (the form is filled without
    // events, so a vehicle's own values are never cleared on load).
    const controls = this.form.controls;
    controls.vehicleType.valueChanges
      .pipe(takeUntilDestroyed())
      .subscribe((code) => {
        const state = this.master();
        const type = this.typeOptions().find((t) => t.code === code);
        const bodies =
          state.kind === 'loaded'
            ? selectableBodyTypes(state.data, type, this.current())
            : [];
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

    const userId$ = inject(AuthSession).userChanges.pipe(
      map((user) => user?.id ?? null),
      distinctUntilChanged(),
      shareReplay({ bufferSize: 1, refCount: true }),
    );

    vehicleMasterData(this.api, userId$, this.masterRetries)
      .pipe(takeUntilDestroyed())
      .subscribe((state) => this.master.set(state));

    combineLatest([
      this.route.paramMap.pipe(
        map((params) => params.get('vehicleId') ?? ''),
        distinctUntilChanged(),
      ),
      userId$,
      this.retries.pipe(startWith(undefined)),
    ])
      .pipe(
        // A new vehicle, user or reload: a save still in flight belongs to
        // what was shown before, so its answer is dropped.
        tap(([vehicleId]) => {
          this.loads++;
          this.submitting.set(false);
          this.vehicleId.set(vehicleId);
        }),
        switchMap(([vehicleId, userId]) =>
          !userId
            ? of<EditState>({ kind: 'signed-out' })
            : GUID.test(vehicleId)
              ? this.load(vehicleId)
              : of<EditState>({ kind: 'not-found' }),
        ),
        takeUntilDestroyed(),
      )
      .subscribe((state) => this.show(state));
  }

  /** Reloads the latest vehicle (after a failure, a 409 or an uncertain save). */
  protected reload(): void {
    // A second click while reloading must not send the request twice.
    if (this.state().kind !== 'loading') {
      this.retries.next();
    }
  }

  protected retryMasterData(): void {
    if (this.master().kind === 'failed') {
      this.masterRetries.next();
    }
  }

  /** Id of an input, for labels and tests. */
  protected inputId(field: SpecificationField): string {
    return `fp-veh-edit-${field}`;
  }

  /** The message under a field: a local check once touched, else the API's. */
  protected errorFor(field: SpecificationField): string | null {
    const local = this.localErrors()[field];
    if (local && (this.submitted() || this.form.controls[field].touched)) {
      return local;
    }
    return this.serverErrors()[field] ?? null;
  }

  protected describedBy(field: SpecificationField): string | null {
    return this.errorFor(field) ? fieldErrorId(this.inputId(field)) : null;
  }

  /** "(ngừng sử dụng)" after an inactive type the vehicle keeps. */
  protected optionLabel(option: { name: string; isActive: boolean }): string {
    return option.isActive ? option.name : `${option.name} (ngừng sử dụng)`;
  }

  protected statusLabel(code: string): string {
    return vehicleLabelOf(VEHICLE_STATUS_LABELS, code);
  }
  protected statusSeverity(code: string): StatusSeverity {
    const severities: Readonly<Record<string, StatusSeverity | undefined>> =
      VEHICLE_STATUS_SEVERITIES;
    return severities[code] ?? 'secondary';
  }

  protected submit(): void {
    const state = this.state();
    if (
      state.kind !== 'editable' ||
      this.master().kind !== 'loaded' ||
      this.saveBlocked()
    ) {
      return;
    }
    this.failure.set(null);
    this.today.set(utcToday());
    this.submitted.set(true);
    this.form.markAllAsTouched();
    if (Object.keys(this.localErrors()).length) {
      this.focusFirstError();
      return;
    }

    const vehicleId = state.vehicle.id;
    const load = this.loads;
    this.submitting.set(true);
    this.api
      .update(vehicleId, {
        specification: toSpecificationRequest(this.form.getRawValue()),
      })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (vehicle) => {
          if (load !== this.loads) {
            return;
          }
          this.submitting.set(false);
          // The API's answer is the new baseline, with the permissions the
          // caller has now; the detail page shows it read again.
          this.show(this.loaded(vehicle));
          this.savedNotice.set(vehicle.id);
          void this.router.navigate(['/vehicles', vehicle.id], {
            replaceUrl: true,
            state: this.listState,
          });
        },
        error: (cause: unknown) => {
          if (load !== this.loads) {
            return;
          }
          this.submitting.set(false);
          this.showFailure(
            describeApiError(cause, {
              messages: VEHICLE_UPDATE_ERROR_MESSAGES,
            }),
          );
        },
      });
  }

  private load(vehicleId: string): Observable<EditState> {
    return this.api.get(vehicleId).pipe(
      map((vehicle) => this.loaded(vehicle)),
      catchError((cause: unknown) => {
        const failure = describeApiError(cause);
        switch (failure.kind) {
          // The session moved on: the new user's vehicle is loaded (or the
          // app goes to the login page); never show this answer.
          case 'session-changed':
          case 'unauthenticated':
            return EMPTY;
          case 'not-found':
            return of<EditState>({ kind: 'not-found' });
          case 'forbidden':
            return of<EditState>({ kind: 'forbidden' });
          default:
            return of<EditState>({ kind: 'failed', failure });
        }
      }),
      startWith<EditState>({ kind: 'loading' }),
    );
  }

  private loaded(vehicle: Vehicle): EditState {
    const reason = vehicleEditBlockedReason(vehicle);
    return reason
      ? { kind: 'blocked', vehicle, reason }
      : { kind: 'editable', vehicle };
  }

  /** Applies a new state; a (re)loaded vehicle becomes the form's baseline. */
  private show(state: EditState): void {
    this.failure.set(null);
    this.serverErrors.set({});
    this.needsReload.set(false);
    this.submitted.set(false);
    // Without events: the vehicle's own values (an inactive type, a body the
    // type no longer lists) are never cleared by the dependent-field rules.
    if (state.kind === 'editable') {
      this.form.reset(specificationValuesOf(state.vehicle), {
        emitEvent: false,
      });
    } else {
      this.form.reset(undefined, { emitEvent: false });
    }
    this.values.set(this.form.getRawValue());
    this.state.set(state);
  }

  private showFailure(failure: ApiErrorDescription): void {
    const state = this.state();
    const block = (reason: BlockedReason): boolean => {
      if (state.kind !== 'editable') {
        return false;
      }
      this.show({ kind: 'blocked', vehicle: state.vehicle, reason });
      return true;
    };
    switch (failure.kind) {
      case 'session-changed':
        return; // The vehicle is reloaded for the new user.
      case 'not-found':
        this.show({ kind: 'not-found' });
        return;
      case 'forbidden':
        if (block('forbidden')) {
          return;
        }
        break;
      case 'business-rule': {
        const code = failure.error.errorCode;
        if (code === 'Vehicle.Decommissioned' && block('decommissioned')) {
          return;
        }
        if (code === 'Vehicle.PartyNotActive' && block('party-not-active')) {
          return;
        }
        break;
      }
      case 'conflict':
        this.needsReload.set(true);
        this.showAlert({ ...failure, message: CONFLICT_MESSAGE });
        return;
    }
    if (vehicleUpdateOutcomeUnknown(failure)) {
      this.needsReload.set(true);
      this.showAlert({
        ...failure,
        message: OUTCOME_UNKNOWN_MESSAGE,
        retryable: false,
      });
      return;
    }

    const fieldErrors: Partial<Record<SpecificationField, string>> = {};
    for (const field of SPECIFICATION_FIELDS) {
      const message = failure.fieldErrors[field];
      if (message) {
        fieldErrors[field] = message;
      }
    }
    const code = failure.error.errorCode;
    const codeField = code ? SPECIFICATION_ERROR_FIELDS[code] : undefined;
    if (codeField) {
      fieldErrors[codeField] = failure.message;
    }
    for (const field of Object.keys(fieldErrors) as SpecificationField[]) {
      if (!this.isShown(field)) {
        delete fieldErrors[field];
      }
    }
    if (Object.keys(fieldErrors).length) {
      // What was typed stays, with the API's message on each refused field.
      this.serverErrors.set(fieldErrors);
      this.failure.set({ ...failure, message: FIELDS_REFUSED_MESSAGE });
      this.focusFirstError();
      return;
    }
    // e.g. a 400 without a known field, a 429, a 401 (the app goes to
    // sign-in), or a request never sent: a message, and Retry where resending
    // is safe.
    this.showAlert(failure);
  }

  private isShown(field: SpecificationField): boolean {
    switch (field) {
      case 'bodyType':
        return !this.noBody();
      case 'hasTrailer':
        return !this.trailerUnsupported();
      case 'trailerType':
      case 'trailerGrossWeight':
        return this.hasTrailer();
      default:
        return true;
    }
  }

  /** Focus stays on Save; the alert is announced and scrolled into view. */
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

  private focusFirstError(): void {
    afterNextRender(
      () => {
        const field = SPECIFICATION_FIELDS.find((name) => this.errorFor(name));
        if (field) {
          this.host.nativeElement
            .querySelector<HTMLElement>(`#${this.inputId(field)}`)
            ?.focus();
        }
      },
      { injector: this.injector },
    );
  }
}
