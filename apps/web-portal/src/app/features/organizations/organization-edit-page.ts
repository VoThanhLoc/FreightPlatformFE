import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
  inject,
  Injector,
  signal,
} from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NonNullableFormBuilder, ReactiveFormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import {
  ApiErrorDescription,
  describeApiError,
  OrganizationsApi,
  SessionUnavailableError,
} from '@freight-platform/api';
import { AuthSession } from '@freight-platform/auth';
import {
  Organization,
  OrganizationErrorCodes,
  OrganizationPermissions,
  OrganizationTypes,
  UpdateOrganizationRequest,
} from '@freight-platform/models';
import { AccessControl } from '@freight-platform/permissions';
import {
  bindBreadcrumbLabel,
  EmptyState,
  ErrorState,
  FieldError,
  fieldErrorId,
  LoadingState,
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
  switchMap,
  tap,
} from 'rxjs';
import {
  normalizableValidator,
  normalizeEmail,
  normalizeOrganizationName,
  normalizeOrganizationType,
  normalizePhoneNumber,
  normalizeTaxCode,
  ORGANIZATION_FIELD_MESSAGES as M,
  requiredText,
} from './organization-fields';
import {
  labelOf,
  ORGANIZATION_STATUS_LABELS,
  ORGANIZATION_TYPE_LABELS,
} from './organization-labels';

type FieldName = keyof UpdateOrganizationRequest;

/** Form order: the first field in error gets focus. */
const FIELDS: readonly FieldName[] = [
  'organizationName',
  'organizationType',
  'taxCode',
  'email',
  'phoneNumber',
];

const FORMAT_MESSAGES: Readonly<Record<FieldName, string>> = {
  organizationName: M.organizationName,
  organizationType: M.organizationType,
  taxCode: M.taxCode,
  email: M.email,
  phoneNumber: M.phoneNumber,
};

const REQUIRED_MESSAGES: Partial<Readonly<Record<FieldName, string>>> = {
  organizationName: M.organizationNameRequired,
  organizationType: M.organizationTypeRequired,
};

export const EDIT_HEADING = 'Chỉnh sửa hồ sơ tổ chức';

const FIELDS_REFUSED_MESSAGE =
  'Không lưu được thay đổi. Vui lòng sửa các trường được đánh dấu.';
/** 409: the organization changed while the API was saving. */
const CONFLICT_MESSAGE =
  'Tổ chức đã bị thay đổi trong lúc lưu. Vui lòng tải lại hồ sơ mới nhất trước khi chỉnh sửa tiếp.';
/** Network failure or 5xx: the update may have been applied. */
const OUTCOME_UNKNOWN_MESSAGE =
  'Không xác nhận được kết quả lưu. Thay đổi có thể đã được lưu. Vui lòng tải lại hồ sơ để kiểm tra trước khi lưu lại.';

/** Why the profile cannot be edited here; the profile itself stays viewable. */
type BlockedReason = 'forbidden' | 'not-active';

const BLOCKED_TEXT: Readonly<
  Record<BlockedReason, { heading: string; message: string }>
> = {
  forbidden: {
    heading: 'Bạn không có quyền chỉnh sửa tổ chức này',
    message:
      'Chỉ thành viên có quyền cập nhật thông tin tổ chức mới chỉnh sửa được hồ sơ. Thay đổi chưa được lưu.',
  },
  'not-active': {
    heading: 'Không thể chỉnh sửa tổ chức này',
    message:
      'Tổ chức hiện không ở trạng thái hoạt động nên không thể chỉnh sửa hồ sơ. Bạn vẫn xem được hồ sơ.',
  },
};

type EditState =
  /** Nobody is signed in (e.g. while sign-out finishes): nothing is shown. */
  | { readonly kind: 'signed-out' }
  | { readonly kind: 'loading' }
  | { readonly kind: 'editable'; readonly organization: Organization }
  | {
      readonly kind: 'blocked';
      readonly organization: Organization;
      readonly reason: BlockedReason;
    }
  /** 404: no such organization, or no active membership (indistinguishable). */
  | { readonly kind: 'not-found' }
  | { readonly kind: 'failed'; readonly failure: ApiErrorDescription };

/**
 * Whether a failed update may still have been applied: the answer was lost
 * (network) or the server failed (5xx) mid-request. Such an update is never
 * resent automatically, as every successful PUT writes an audit entry; the
 * user reloads the profile first. Definite outcomes: any 4xx, a request never
 * sent (`SessionUnavailableError`), and a failed token renewal that a 401 on
 * the update started (the update itself was refused with that 401).
 */
export function updateOutcomeUnknown(failure: ApiErrorDescription): boolean {
  if (failure.kind !== 'unavailable') {
    return false;
  }
  const cause = failure.cause;
  if (cause instanceof SessionUnavailableError) {
    return false;
  }
  if (cause instanceof HttpErrorResponse && cause.url) {
    const path = new URL(cause.url, 'http://origin').pathname;
    return /\/api\/organizations\/[^/]+$/.test(path);
  }
  return true;
}

/** Whether this profile's own membership may update it now (decision B1). */
function blockedReasonOf(
  access: AccessControl,
  organization: Organization,
): BlockedReason | null {
  if (
    !access.canFor(organization, {
      organizationPermissions: [OrganizationPermissions.OrganizationUpdate],
    })
  ) {
    return 'forbidden';
  }
  return organization.status === 'ACTIVE' ? null : 'not-active';
}

/**
 * Edits an organization's profile (`PUT /api/organizations/{id}`, a full
 * replacement of name, type, tax code, e-mail and phone number).
 *
 * The latest profile is loaded first and decides, from its own `membership`
 * and status, whether editing is offered; the API stays the authority. Saving
 * sends all five fields (empty optional ones as `null`, which clears them) and
 * is offered only when a value differs from the loaded profile. The API's
 * answer becomes the new baseline. The API has no concurrency token, so a
 * stale edit cannot always be detected: after a 409 or an uncertain outcome
 * the profile must be reloaded before saving again.
 *
 * Never changes the active organization.
 */
@Component({
  selector: 'fp-organization-edit-page',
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
  templateUrl: './organization-edit-page.html',
  styleUrl: './organization-edit-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class OrganizationEditPage {
  private readonly api = inject(OrganizationsApi);
  private readonly access = inject(AccessControl);
  private readonly route = inject(ActivatedRoute);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);

  protected readonly heading = EDIT_HEADING;
  protected readonly typeOptions = OrganizationTypes.map((type) => ({
    value: type,
    label: ORGANIZATION_TYPE_LABELS[type],
  }));

  protected readonly form = inject(NonNullableFormBuilder).group({
    organizationName: [
      '',
      [requiredText, normalizableValidator(normalizeOrganizationName)],
    ],
    organizationType: [
      '',
      [requiredText, normalizableValidator(normalizeOrganizationType)],
    ],
    taxCode: ['', normalizableValidator(normalizeTaxCode)],
    email: ['', normalizableValidator(normalizeEmail)],
    phoneNumber: ['', normalizableValidator(normalizePhoneNumber)],
  });
  private readonly formValue = signal(this.form.getRawValue());

  protected readonly state = signal<EditState>({ kind: 'loading' });
  protected readonly organizationId = signal('');
  protected readonly submitting = signal(false);
  /** The last save succeeded and nothing was changed since. */
  protected readonly saved = signal(false);
  /** After a 409 or an uncertain outcome: reload before saving again. */
  protected readonly needsReload = signal(false);
  /** A failure not tied to one field (shown above the form). */
  protected readonly failure = signal<ApiErrorDescription | null>(null);
  /** Field errors from the API, until that field is edited. */
  protected readonly serverErrors = signal<
    Partial<Readonly<Record<FieldName, string>>>
  >({});

  private readonly retries = new Subject<void>();
  /**
   * Bumped by every (re)load: the answer of a save sent before belongs to
   * what was shown then and is ignored. The request is not aborted (the API
   * may apply it anyway); only its answer is dropped.
   */
  private loads = 0;

  protected readonly fieldErrorId = fieldErrorId;

  protected readonly organization = computed(() => {
    const state = this.state();
    return state.kind === 'editable' || state.kind === 'blocked'
      ? state.organization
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
  protected readonly statusLabel = computed(() => {
    const organization = this.organization();
    return organization
      ? labelOf(ORGANIZATION_STATUS_LABELS, organization.status)
      : '';
  });
  protected readonly profileLink = computed(() => [
    '/organizations',
    this.organizationId(),
  ]);

  /**
   * True when every field normalizes to the value the profile already has:
   * saving would change nothing (but still write an audit entry). An invalid
   * value counts as a change, so Save shows what is wrong.
   */
  protected readonly unchanged = computed(() => {
    const state = this.state();
    this.formValue();
    if (state.kind !== 'editable' || this.form.invalid) {
      return false;
    }
    const request = this.toRequest();
    const organization = state.organization;
    return FIELDS.every((field) => request[field] === organization[field]);
  });

  protected readonly saveBlocked = computed(
    () => this.submitting() || this.unchanged() || this.needsReload(),
  );

  constructor() {
    // The breadcrumb item of the profile (the parent route) shows the name.
    bindBreadcrumbLabel(
      () => this.organization()?.organizationName,
      this.route.parent ?? this.route,
    );

    this.form.valueChanges.pipe(takeUntilDestroyed()).subscribe(() => {
      this.formValue.set(this.form.getRawValue());
      this.saved.set(false);
    });
    for (const field of FIELDS) {
      this.form.controls[field].valueChanges
        .pipe(takeUntilDestroyed())
        .subscribe(() => {
          if (this.serverErrors()[field]) {
            const rest = { ...this.serverErrors() };
            delete rest[field];
            this.serverErrors.set(rest);
          }
        });
    }

    const userId$ = inject(AuthSession).userChanges.pipe(
      map((user) => user?.id ?? null),
      distinctUntilChanged(),
    );
    combineLatest([
      this.route.paramMap.pipe(
        map((params) => params.get('organizationId') ?? ''),
        distinctUntilChanged(),
      ),
      userId$,
      this.retries.pipe(startWith(undefined)),
    ])
      .pipe(
        // A new organization, user or reload: a save still in flight belongs
        // to what was shown before, so its answer is dropped.
        tap(([organizationId]) => {
          this.loads++;
          this.submitting.set(false);
          this.organizationId.set(organizationId);
        }),
        switchMap(([organizationId, userId]) =>
          userId
            ? this.load(organizationId)
            : of<EditState>({ kind: 'signed-out' }),
        ),
        takeUntilDestroyed(),
      )
      .subscribe((state) => this.show(state));
  }

  /** Reloads the latest profile (after a failure, a 409 or an uncertain save). */
  protected reload(): void {
    this.retries.next();
  }

  protected inputId(field: FieldName): string {
    return `fp-org-edit-${field}`;
  }

  /** The message under a field: a local check once touched, else the API's. */
  protected errorFor(field: FieldName): string | null {
    const control = this.form.controls[field];
    if (control.touched && control.errors) {
      return control.hasError('required')
        ? (REQUIRED_MESSAGES[field] ?? FORMAT_MESSAGES[field])
        : FORMAT_MESSAGES[field];
    }
    return this.serverErrors()[field] ?? null;
  }

  protected describedBy(field: FieldName, hint = false): string | null {
    const ids = [
      hint ? `${this.inputId(field)}-hint` : null,
      this.errorFor(field) ? fieldErrorId(this.inputId(field)) : null,
    ].filter(Boolean);
    return ids.length ? ids.join(' ') : null;
  }

  protected submit(): void {
    const state = this.state();
    if (state.kind !== 'editable' || this.saveBlocked()) {
      return;
    }
    this.failure.set(null);
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      this.focusFirstError();
      return;
    }

    this.submitting.set(true);
    const load = this.loads;
    this.api.update(state.organization.id, this.toRequest()).subscribe({
      next: (organization) => {
        if (load === this.loads) {
          // The API's normalized profile is the new baseline.
          this.submitting.set(false);
          this.show(this.loaded(organization));
          this.saved.set(true);
        }
      },
      error: (cause: unknown) => {
        if (load === this.loads) {
          this.submitting.set(false);
          this.showFailure(describeApiError(cause));
        }
      },
    });
  }

  private load(organizationId: string): Observable<EditState> {
    return this.api.get(organizationId).pipe(
      map((organization) => this.loaded(organization)),
      catchError((cause: unknown) => {
        const failure = describeApiError(cause);
        switch (failure.kind) {
          // The session moved on: the new user's profile is loaded (or the
          // app goes to the login page); never show this answer.
          case 'session-changed':
          case 'unauthenticated':
            return EMPTY;
          case 'not-found':
            return of<EditState>({ kind: 'not-found' });
          default:
            return of<EditState>({ kind: 'failed', failure });
        }
      }),
      startWith<EditState>({ kind: 'loading' }),
    );
  }

  private loaded(organization: Organization): EditState {
    const reason = blockedReasonOf(this.access, organization);
    return reason
      ? { kind: 'blocked', organization, reason }
      : { kind: 'editable', organization };
  }

  /** Applies a new state; a (re)loaded profile becomes the form's baseline. */
  private show(state: EditState): void {
    this.failure.set(null);
    this.serverErrors.set({});
    this.needsReload.set(false);
    this.saved.set(false);
    if (state.kind === 'editable') {
      const o = state.organization;
      this.form.reset({
        organizationName: o.organizationName,
        organizationType: o.organizationType,
        taxCode: o.taxCode ?? '',
        email: o.email ?? '',
        phoneNumber: o.phoneNumber ?? '',
      });
    } else {
      this.form.reset();
    }
    this.state.set(state);
  }

  private showFailure(failure: ApiErrorDescription): void {
    const state = this.state();
    switch (failure.kind) {
      case 'session-changed':
        return; // The profile is reloaded for the new user.
      case 'not-found':
        this.show({ kind: 'not-found' });
        return;
      case 'forbidden':
        if (state.kind === 'editable') {
          this.show({ ...state, kind: 'blocked', reason: 'forbidden' });
          return;
        }
        break;
      case 'business-rule':
        if (
          failure.error.errorCode === OrganizationErrorCodes.NotActive &&
          state.kind === 'editable'
        ) {
          this.show({ ...state, kind: 'blocked', reason: 'not-active' });
          return;
        }
        break;
      case 'conflict':
        this.needsReload.set(true);
        this.showAlert({ ...failure, message: CONFLICT_MESSAGE });
        return;
    }
    if (updateOutcomeUnknown(failure)) {
      this.needsReload.set(true);
      this.showAlert({
        ...failure,
        message: OUTCOME_UNKNOWN_MESSAGE,
        retryable: false,
      });
      return;
    }
    const fieldErrors: Partial<Record<FieldName, string>> = {};
    for (const field of FIELDS) {
      const message = failure.fieldErrors[field];
      if (message) {
        fieldErrors[field] = message;
      }
    }
    if (Object.keys(fieldErrors).length) {
      // What was typed stays, with the API's message on each refused field.
      this.serverErrors.set(fieldErrors);
      this.failure.set({ ...failure, message: FIELDS_REFUSED_MESSAGE });
      this.focusFirstError();
      return;
    }
    // e.g. a 400 without a known field, 401 (the app goes to sign-in), or a
    // request never sent: a message, and Retry where resending is safe.
    this.showAlert(failure);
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

  /** All five fields, every time: the PUT replaces the whole profile. */
  private toRequest(): UpdateOrganizationRequest {
    const value = this.form.getRawValue();
    const optional = (
      input: string,
      normalize: (s: string) => string | null,
    ) => (input.trim() ? normalize(input) : null);
    // Only called with a valid form, so the required values normalize.
    return {
      organizationName: normalizeOrganizationName(value.organizationName) ?? '',
      organizationType:
        normalizeOrganizationType(value.organizationType) ?? 'OTHER',
      taxCode: optional(value.taxCode, normalizeTaxCode),
      email: optional(value.email, normalizeEmail),
      phoneNumber: optional(value.phoneNumber, normalizePhoneNumber),
    };
  }

  private focusFirstError(): void {
    afterNextRender(
      () => {
        const field = FIELDS.find((name) => this.errorFor(name));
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
