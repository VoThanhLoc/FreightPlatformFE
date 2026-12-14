import { Location } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  ActivatedRoute,
  convertToParamMap,
  Router,
  RouterLink,
} from '@angular/router';
import {
  ApiErrorDescription,
  describeApiError,
  VehiclesApi,
} from '@freight-platform/api';
import { AuthSession } from '@freight-platform/auth';
import {
  CreateVehicleAgreementRequest,
  Vehicle,
  VehicleAgreement,
  VehicleAgreementType,
  VehicleAgreementTypes,
  VehicleOwnership,
  VehicleOwnershipErrorCodes,
} from '@freight-platform/models';
import {
  ErrorState,
  FieldError,
  fieldErrorId,
  LoadingState,
  EmptyState,
  PageContainer,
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
  startWith,
  Subject,
  Subscription,
  switchMap,
} from 'rxjs';
import {
  AGREEMENT_CREATE_MESSAGES,
  agreementCreateOutcomeUnknown,
  matchesCreatedAgreement,
  RECONCILE_MAX_PAGES,
  RECONCILE_PAGE_SIZE,
  VEHICLE_AGREEMENT_CREATE_ERROR_FIELDS,
  VEHICLE_AGREEMENT_CREATE_ERROR_MESSAGES,
  VEHICLE_AGREEMENT_MODEL_FIELDS,
  vehicleAgreementCreateAllowed,
  VehicleAgreementField,
  validateVehicleAgreementForm,
} from './vehicle-agreement-create';
import {
  ownerPartyOf,
  toCreateVehicleAgreementRequest,
  vehicleOperatorError,
  VehicleOperatorSelection,
  VehiclePartyRef,
} from './vehicle-agreement-operator';
import { VehicleAgreementOperatorField } from './vehicle-agreement-operator-field';
import {
  parseVehicleAgreementQuery,
  VEHICLE_AGREEMENT_QUERY_STATE,
  vehicleAgreementQueryParams,
} from './vehicle-agreement-query';
import {
  OPEN_ENDED,
  summarizeVehicleAgreement,
} from './vehicle-agreement-fields';
import {
  formatVehicleDate,
  VEHICLE_AGREEMENT_TYPE_LABELS,
  vehicleLabelOf,
} from './vehicle-labels';
import {
  parseVehicleListQuery,
  VEHICLE_LIST_QUERY_STATE,
  vehicleListQueryParams,
} from './vehicle-list-query';

/** The API routes `{id:guid}`: anything else can never be a vehicle. */
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** What one sentence per agreement type says about its rights. */
export const VEHICLE_AGREEMENT_TYPE_HINTS: Readonly<
  Record<VehicleAgreementType, string>
> = {
  OWNER_OPERATED:
    'Chủ sở hữu hiện tại tự khai thác phương tiện (quyền độc quyền).',
  LEASE: 'Cho một bên khác thuê phương tiện để khai thác (quyền độc quyền).',
  AFFILIATION:
    'Phương tiện liên kết khai thác với một bên khác (quyền độc quyền).',
  SERVICE_CONTRACT:
    'Một bên khác dùng phương tiện theo hợp đồng dịch vụ (không độc quyền).',
};

/** `start – end` (or open-ended), as calendar days: no time zone. */
export function agreementPeriodOf(agreement: VehicleAgreement): string {
  return `${formatVehicleDate(agreement.startDate)} – ${
    agreement.endDate ? formatVehicleDate(agreement.endDate) : OPEN_ENDED
  }`;
}

type ContextState =
  /** Nobody is signed in (e.g. while sign-out finishes). */
  | { readonly kind: 'signed-out' }
  | { readonly kind: 'loading' }
  /** 404 (or an id that is not a GUID): no such vehicle, or no relation. */
  | { readonly kind: 'not-found' }
  /** The vehicle answer does not offer creating an agreement. */
  | { readonly kind: 'not-allowed'; readonly vehicle: Vehicle | null }
  /** No verified owner (404 `Ownership.NoVerifiedOwner`): nobody to grant it. */
  | { readonly kind: 'no-owner'; readonly vehicle: Vehicle }
  | { readonly kind: 'failed'; readonly failure: ApiErrorDescription }
  | {
      readonly kind: 'ready';
      readonly vehicle: Vehicle;
      readonly ownership: VehicleOwnership;
      readonly owner: VehiclePartyRef;
    };

type Submission =
  | { readonly kind: 'editing'; readonly failure: ApiErrorDescription | null }
  | { readonly kind: 'sending' }
  /** `reconciled`: found by reading the drafts after an unknown outcome. */
  | {
      readonly kind: 'created';
      readonly agreement: VehicleAgreement;
      readonly reconciled: boolean;
    }
  | { readonly kind: 'reconciling' }
  /**
   * The create request's outcome is still unknown: `candidates` are drafts
   * that may be it (none, or more than one); `readFailure` when the drafts
   * could not be read.
   */
  | {
      readonly kind: 'uncertain';
      readonly candidates: readonly VehicleAgreement[];
      readonly readFailure: ApiErrorDescription | null;
      readonly traceId: string | null;
    };

/** A create request that was sent, kept to reconcile its unknown outcome. */
interface SentRequest {
  readonly vehicleId: string;
  readonly request: CreateVehicleAgreementRequest;
  readonly owner: VehiclePartyRef;
  readonly sentAt: number;
  readonly traceId: string | null;
}

/**
 * Creating an operating agreement of a vehicle, as a DRAFT
 * (`POST /api/vehicles/{vehicleId}/operating-agreements`).
 *
 * Offered only when the vehicle answer allows it
 * (`vehicleAgreementCreateAllowed`: `VEHICLES.AGREEMENT.MANAGE`, not
 * decommissioned, ownership VERIFIED) and the current ownership
 * (`GET …/ownerships/current`) names a verified owner: the owner side of the
 * agreement, shown read-only and never sent (the API takes it). Without a
 * verified owner nothing can be created, and no owner is made up from the
 * signed-in user.
 *
 * The operator is chosen with the operator picker (none for
 * `OWNER_OPERATED`); the dates are calendar days (`yyyy-MM-dd`), never
 * converted through a time zone. No agreement document is offered: the
 * portal has no document selection yet.
 *
 * The request is sent once per click (a second click while sending sends
 * nothing). A created draft is shown with a link to its page, where it can be
 * submitted: creating never submits. A definite refusal is shown on its
 * field, or above the form; when the outcome is unknown (network, 5xx or an
 * unexpected answer), the request is **never sent again** on its own: the
 * vehicle's drafts are read to find it, and when that does not settle it the
 * user is asked to check before creating again.
 *
 * Another vehicle or user resets everything; a request in flight is then
 * dropped (its outcome is the previous context's).
 */
@Component({
  selector: 'fp-vehicle-agreement-create-page',
  imports: [
    ButtonModule,
    EmptyState,
    ErrorState,
    FieldError,
    InputTextModule,
    LoadingState,
    PageContainer,
    RouterLink,
    StatusTag,
    VehicleAgreementOperatorField,
  ],
  templateUrl: './vehicle-agreement-create-page.html',
  styleUrl: './vehicle-agreement-create-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class VehicleAgreementCreatePage {
  private readonly api = inject(VehiclesApi);
  private readonly route = inject(ActivatedRoute);

  protected readonly fieldErrorId = fieldErrorId;
  protected readonly typeOptions = VehicleAgreementTypes.map((value) => ({
    value,
    label: vehicleLabelOf(VEHICLE_AGREEMENT_TYPE_LABELS, value),
  }));
  protected readonly formatDate = formatVehicleDate;

  /** The navigation state this page was opened with: the lists to go back to. */
  private readonly openedWith = (inject(Router).currentNavigation()?.extras
    .state ??
    inject(Location).getState() ??
    {}) as Record<string, unknown>;
  /** Back to the vehicle's agreements tab, with the list it came from. */
  protected readonly backQueryParams = vehicleAgreementQueryParams(
    parseVehicleAgreementQuery(
      convertToParamMap(this.openedWith[VEHICLE_AGREEMENT_QUERY_STATE] ?? {}),
    ),
  );
  /** The vehicle page keeps its own way back to the vehicle list. */
  protected readonly backState = {
    [VEHICLE_LIST_QUERY_STATE]: vehicleListQueryParams(
      parseVehicleListQuery(
        convertToParamMap(this.openedWith[VEHICLE_LIST_QUERY_STATE] ?? {}),
      ),
    ),
  };
  /** State for the agreement page: the same ways back. */
  protected readonly detailState = {
    ...this.backState,
    [VEHICLE_AGREEMENT_QUERY_STATE]: this.backQueryParams,
  };

  protected readonly vehicleId = signal('');
  protected readonly context = signal<ContextState>({ kind: 'loading' });
  protected readonly submission = signal<Submission>({
    kind: 'editing',
    failure: null,
  });

  protected readonly agreementType = signal<VehicleAgreementType | null>(null);
  protected readonly startDate = signal('');
  protected readonly endDate = signal('');
  protected readonly operator = signal<VehicleOperatorSelection | null>(null);
  /** A submit was attempted: the form's own errors are shown. */
  protected readonly attempted = signal(false);
  /** Refusals of the API, on their field, until that field changes. */
  protected readonly serverErrors = signal<
    Partial<Record<VehicleAgreementField, string>>
  >({});

  private readonly contextRetries = new Subject<void>();
  private contextKey = '';
  private createRequest: Subscription | null = null;
  private reconcileRequest: Subscription | null = null;
  private sent: SentRequest | null = null;

  protected readonly ready = computed(() => {
    const context = this.context();
    return context.kind === 'ready' ? context : null;
  });
  protected readonly vehicleLink = computed(() => [
    '/vehicles',
    this.vehicleId(),
  ]);
  protected readonly owner = computed(() => this.ready()?.owner ?? null);
  protected readonly ownerView = computed(() => {
    const ready = this.ready();
    return ready
      ? {
          type: ready.owner.type === 'USER' ? 'Cá nhân' : 'Tổ chức',
          id: ready.owner.id,
          since: formatVehicleDate(ready.ownership.ownershipStartDate),
          plate: ready.vehicle.licensePlate,
        }
      : null;
  });
  protected readonly typeHint = computed(() => {
    const type = this.agreementType();
    return type ? VEHICLE_AGREEMENT_TYPE_HINTS[type] : null;
  });
  protected readonly busy = computed(() => {
    const kind = this.submission().kind;
    return kind === 'sending' || kind === 'reconciling';
  });
  protected readonly formFailure = computed(() => {
    const submission = this.submission();
    return submission.kind === 'editing' ? submission.failure : null;
  });
  private readonly formErrors = computed(() =>
    validateVehicleAgreementForm(
      {
        agreementType: this.agreementType(),
        startDate: this.startDate(),
        endDate: this.endDate(),
      },
      this.ready()?.ownership.ownershipStartDate ?? null,
    ),
  );
  /** The error shown on each field: the API's, else the form's after a submit. */
  protected readonly errors = computed(() => {
    const server = this.serverErrors();
    const own = this.attempted() ? this.formErrors() : null;
    return {
      agreementType: server.agreementType ?? own?.agreementType ?? null,
      startDate: server.startDate ?? own?.startDate ?? null,
      endDate: server.endDate ?? own?.endDate ?? null,
      operator: server.operator ?? null,
    };
  });
  protected readonly created = computed(() => {
    const submission = this.submission();
    if (submission.kind !== 'created') {
      return null;
    }
    return {
      ...submission,
      summary: summarizeVehicleAgreement(submission.agreement),
      period: agreementPeriodOf(submission.agreement),
      link: [
        '/vehicles',
        submission.agreement.vehicleId,
        'agreements',
        submission.agreement.id,
      ],
    };
  });
  protected readonly uncertain = computed(() => {
    const submission = this.submission();
    if (submission.kind !== 'uncertain') {
      return null;
    }
    return {
      ...submission,
      candidates: submission.candidates.map((agreement) => ({
        agreement,
        summary: summarizeVehicleAgreement(agreement),
        period: agreementPeriodOf(agreement),
        link: ['/vehicles', agreement.vehicleId, 'agreements', agreement.id],
      })),
    };
  });

  constructor() {
    const userId$ = inject(AuthSession).userChanges.pipe(
      map((user) => user?.id ?? null),
      distinctUntilChanged(),
    );
    combineLatest([
      this.route.paramMap.pipe(
        map((params) => params.get('vehicleId') ?? ''),
        distinctUntilChanged(),
      ),
      userId$,
      this.contextRetries.pipe(startWith(undefined)),
    ])
      .pipe(
        switchMap(([vehicleId, userId]) => {
          this.vehicleId.set(vehicleId);
          // Another vehicle or user: nothing of the previous one stays.
          const key = `${userId}|${vehicleId}`;
          if (key !== this.contextKey) {
            this.contextKey = key;
            this.resetForm();
          }
          return !userId
            ? of<ContextState>({ kind: 'signed-out' })
            : GUID.test(vehicleId)
              ? this.loadContext(vehicleId)
              : of<ContextState>({ kind: 'not-found' });
        }),
        takeUntilDestroyed(),
      )
      .subscribe((state) => this.context.set(state));
  }

  protected retryContext(): void {
    this.contextRetries.next();
  }

  protected chooseType(event: Event): void {
    const value = (event.target as HTMLSelectElement).value;
    this.agreementType.set(
      VehicleAgreementTypes.find((type) => type === value) ?? null,
    );
    this.clearServerErrors('agreementType', 'operator');
  }

  protected typeStart(event: Event): void {
    this.startDate.set((event.target as HTMLInputElement).value);
    this.clearServerErrors('startDate', 'endDate');
  }

  protected typeEnd(event: Event): void {
    this.endDate.set((event.target as HTMLInputElement).value);
    this.clearServerErrors('endDate');
  }

  protected chooseOperator(selection: VehicleOperatorSelection | null): void {
    this.operator.set(selection);
    this.clearServerErrors('operator');
  }

  /** Sends the create request once, if the form is valid. */
  protected create(): void {
    const ready = this.ready();
    if (this.submission().kind !== 'editing' || !ready) {
      return; // Sending, or settled: a second click sends nothing.
    }
    this.attempted.set(true);
    const type = this.agreementType();
    const errors = this.formErrors();
    const operatorError = type
      ? vehicleOperatorError(type, this.operator(), ready.owner)
      : null;
    if (
      !type ||
      errors.agreementType ||
      errors.startDate ||
      errors.endDate ||
      operatorError
    ) {
      return;
    }
    const request = toCreateVehicleAgreementRequest(
      type,
      {
        startDate: this.startDate().trim(),
        endDate: this.endDate().trim() || null,
      },
      this.operator(),
      ready.owner,
    );
    if (!request) {
      return;
    }
    const vehicleId = ready.vehicle.id;
    this.serverErrors.set({});
    this.submission.set({ kind: 'sending' });
    const sentAt = Date.now();
    this.createRequest = this.api
      .createAgreement(vehicleId, request)
      .subscribe({
        next: (agreement) => {
          this.createRequest = null;
          this.submission.set({
            kind: 'created',
            agreement,
            reconciled: false,
          });
        },
        error: (cause: unknown) => {
          this.createRequest = null;
          this.createFailed(cause, {
            vehicleId,
            request,
            owner: ready.owner,
            sentAt,
            traceId: null,
          });
        },
      });
  }

  /** Reads the drafts again to settle an unknown outcome (reads only). */
  protected checkAgain(): void {
    if (this.sent && this.submission().kind === 'uncertain') {
      this.reconcile(this.sent);
    }
  }

  /**
   * The user checked and wants the form back (values kept): creating again
   * is their explicit choice, one more click.
   */
  protected backToForm(): void {
    if (this.submission().kind === 'uncertain') {
      this.sent = null;
      this.submission.set({ kind: 'editing', failure: null });
    }
  }

  protected createAnother(): void {
    this.resetForm();
  }

  private loadContext(vehicleId: string): Observable<ContextState> {
    return this.api.get(vehicleId).pipe(
      switchMap((vehicle) =>
        !vehicleAgreementCreateAllowed(vehicle)
          ? of<ContextState>({ kind: 'not-allowed', vehicle })
          : this.api.currentOwnership(vehicleId).pipe(
              map((ownership): ContextState => {
                const owner =
                  ownership.status === 'VERIFIED'
                    ? ownerPartyOf(ownership)
                    : null;
                return owner
                  ? { kind: 'ready', vehicle, ownership, owner }
                  : { kind: 'no-owner', vehicle };
              }),
              catchError((cause: unknown) => {
                const failure = describeApiError(cause);
                if (
                  failure.error.errorCode ===
                  VehicleOwnershipErrorCodes.NoVerifiedOwner
                ) {
                  return of<ContextState>({ kind: 'no-owner', vehicle });
                }
                return this.contextFailed(failure, vehicle);
              }),
            ),
      ),
      catchError((cause: unknown) =>
        this.contextFailed(describeApiError(cause), null),
      ),
      startWith<ContextState>({ kind: 'loading' }),
    );
  }

  private contextFailed(
    failure: ApiErrorDescription,
    vehicle: Vehicle | null,
  ): Observable<ContextState> {
    switch (failure.kind) {
      // The session moved on: the new user's context is read (or the app
      // goes to the login page); never show this answer.
      case 'session-changed':
      case 'unauthenticated':
        return EMPTY;
      case 'not-found':
        return of<ContextState>({ kind: 'not-found' });
      case 'forbidden':
        return of<ContextState>({ kind: 'not-allowed', vehicle });
      default:
        return of<ContextState>({ kind: 'failed', failure });
    }
  }

  private createFailed(cause: unknown, sent: SentRequest): void {
    const failure = describeApiError(cause, {
      messages: VEHICLE_AGREEMENT_CREATE_ERROR_MESSAGES,
    });
    const code = failure.error.errorCode ?? '';
    const field = VEHICLE_AGREEMENT_CREATE_ERROR_FIELDS[code];
    switch (failure.kind) {
      // The session moved on: the context resets (or the app goes to the
      // login page).
      case 'session-changed':
      case 'unauthenticated':
        this.submission.set({ kind: 'editing', failure: null });
        return;
      case 'validation': {
        if (field) {
          this.refusedOn(field, failure.message);
          return;
        }
        const fields: Partial<Record<VehicleAgreementField, string>> = {};
        for (const [key, message] of Object.entries(failure.fieldErrors)) {
          const target = VEHICLE_AGREEMENT_MODEL_FIELDS[key];
          if (target) {
            fields[target] ??= message;
          }
        }
        this.serverErrors.set(fields);
        this.submission.set({
          kind: 'editing',
          failure: Object.keys(fields).length ? null : failure,
        });
        return;
      }
      case 'business-rule':
        if (field) {
          this.refusedOn(field, failure.message);
          return;
        }
        // The vehicle or its ownership changed on the server's side: shown,
        // and the context read again (it may no longer allow creating).
        this.refusedAndReload(failure);
        return;
      case 'forbidden':
      case 'conflict':
      case 'not-found':
        this.refusedAndReload(failure);
        return;
      case 'rate-limited':
        this.submission.set({ kind: 'editing', failure });
        return;
      case 'unavailable':
        if (!agreementCreateOutcomeUnknown(failure)) {
          this.submission.set({ kind: 'editing', failure });
          return;
        }
        break;
      default:
        // An answer this page does not know: the outcome is unknown.
        break;
    }
    this.reconcile({ ...sent, traceId: failure.error.traceId ?? null });
  }

  private refusedOn(field: VehicleAgreementField, message: string): void {
    this.serverErrors.set({ [field]: message });
    this.submission.set({ kind: 'editing', failure: null });
  }

  private refusedAndReload(failure: ApiErrorDescription): void {
    this.submission.set({ kind: 'editing', failure });
    this.contextRetries.next();
  }

  /**
   * Reads the vehicle's drafts to find the one the request may have created:
   * exactly one match settles it as created; none or several leave it
   * unknown. Never sends the create request again.
   */
  private reconcile(sent: SentRequest): void {
    this.sent = sent;
    this.reconcileRequest?.unsubscribe();
    this.submission.set({ kind: 'reconciling' });
    this.reconcileRequest = this.readDrafts(sent.vehicleId, 1, []).subscribe({
      next: (drafts) => {
        const candidates = drafts.filter((agreement) =>
          matchesCreatedAgreement(
            agreement,
            sent.request,
            sent.owner,
            sent.sentAt,
          ),
        );
        this.submission.set(
          candidates.length === 1
            ? { kind: 'created', agreement: candidates[0], reconciled: true }
            : {
                kind: 'uncertain',
                candidates,
                readFailure: null,
                traceId: sent.traceId,
              },
        );
      },
      error: (cause: unknown) => {
        const readFailure = describeApiError(cause);
        if (
          readFailure.kind === 'session-changed' ||
          readFailure.kind === 'unauthenticated'
        ) {
          return;
        }
        this.submission.set({
          kind: 'uncertain',
          candidates: [],
          readFailure,
          traceId: sent.traceId,
        });
      },
    });
  }

  private readDrafts(
    vehicleId: string,
    page: number,
    found: readonly VehicleAgreement[],
  ): Observable<readonly VehicleAgreement[]> {
    return this.api
      .listAgreements(vehicleId, {
        status: 'DRAFT',
        page,
        pageSize: RECONCILE_PAGE_SIZE,
      })
      .pipe(
        switchMap((result) => {
          const all = [...found, ...result.items];
          return page < result.totalPages && page < RECONCILE_MAX_PAGES
            ? this.readDrafts(vehicleId, page + 1, all)
            : of(all);
        }),
      );
  }

  private clearServerErrors(...fields: VehicleAgreementField[]): void {
    const current = this.serverErrors();
    if (fields.some((field) => current[field])) {
      const next = { ...current };
      for (const field of fields) {
        delete next[field];
      }
      this.serverErrors.set(next);
    }
  }

  private resetForm(): void {
    this.createRequest?.unsubscribe();
    this.createRequest = null;
    this.reconcileRequest?.unsubscribe();
    this.reconcileRequest = null;
    this.sent = null;
    this.agreementType.set(null);
    this.startDate.set('');
    this.endDate.set('');
    this.operator.set(null);
    this.attempted.set(false);
    this.serverErrors.set({});
    this.submission.set({ kind: 'editing', failure: null });
  }

  /** Exposed for the template: the start date's earliest value. */
  protected readonly minStart = computed(
    () => this.ready()?.ownership.ownershipStartDate ?? null,
  );
  protected readonly messages = AGREEMENT_CREATE_MESSAGES;
}
