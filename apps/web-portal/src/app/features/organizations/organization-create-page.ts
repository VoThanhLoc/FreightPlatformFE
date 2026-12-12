import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  inject,
  Injector,
  signal,
} from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { NonNullableFormBuilder, ReactiveFormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import {
  ApiErrorDescription,
  describeApiError,
  OrganizationsApi,
  SessionUnavailableError,
} from '@freight-platform/api';
import { AuthSession } from '@freight-platform/auth';
import {
  CreateOrganizationRequest,
  OrganizationErrorCodes,
  OrganizationTypes,
} from '@freight-platform/models';
import { FieldError, fieldErrorId, PageContainer } from '@freight-platform/ui';
import { ButtonModule } from 'primeng/button';
import { InputTextModule } from 'primeng/inputtext';
import { distinctUntilChanged, map, skip } from 'rxjs';
import {
  normalizableValidator,
  normalizeEmail,
  normalizeOrganizationCode,
  normalizeOrganizationName,
  normalizeOrganizationType,
  normalizePhoneNumber,
  normalizeTaxCode,
  ORGANIZATION_FIELD_MESSAGES as M,
  requiredText,
} from './organization-fields';
import { ORGANIZATION_TYPE_LABELS } from './organization-labels';

type FieldName =
  | 'organizationCode'
  | 'organizationName'
  | 'organizationType'
  | 'taxCode'
  | 'email'
  | 'phoneNumber';

/** Form order: the first field in error gets focus. */
const FIELDS: readonly FieldName[] = [
  'organizationName',
  'organizationCode',
  'organizationType',
  'taxCode',
  'email',
  'phoneNumber',
];

const FORMAT_MESSAGES: Readonly<Record<FieldName, string>> = {
  organizationCode: M.organizationCode,
  organizationName: M.organizationName,
  organizationType: M.organizationType,
  taxCode: M.taxCode,
  email: M.email,
  phoneNumber: M.phoneNumber,
};

const REQUIRED_MESSAGES: Partial<Readonly<Record<FieldName, string>>> = {
  organizationCode: M.organizationCodeRequired,
  organizationName: M.organizationNameRequired,
  organizationType: M.organizationTypeRequired,
};

/** Shown above the form when the API refused one or more fields. */
const FIELDS_REFUSED_MESSAGE =
  'Không tạo được tổ chức. Vui lòng sửa các trường được đánh dấu.';

/**
 * The request may have reached the API and the organization may exist: the
 * answer was lost (network) or the server failed (5xx) mid-request.
 */
const OUTCOME_UNKNOWN_MESSAGE =
  'Không xác nhận được kết quả tạo tổ chức. Tổ chức có thể đã được tạo. Vui lòng kiểm tra danh sách tổ chức trước khi gửi lại.';

/** The code is taken after an attempt with it whose outcome was unknown. */
const MAYBE_CREATED_MESSAGE =
  'Mã tổ chức này đã được sử dụng, có thể bởi chính tổ chức bạn vừa tạo ở lần gửi trước. Vui lòng kiểm tra danh sách tổ chức.';

/**
 * Whether a failed create may still have created the organization.
 * `POST /api/organizations` is not idempotent (and the API offers no
 * idempotency key), so such a failure is never retried automatically and no
 * Retry button is offered. Definite outcomes are: any 4xx (the API refused),
 * a request that was never sent (`SessionUnavailableError`: the session could
 * not be renewed for now), and a failure of the token renewal that a 401 on
 * the create started (the create itself was refused with that 401).
 */
export function createOutcomeUnknown(failure: ApiErrorDescription): boolean {
  if (failure.kind !== 'unavailable') {
    return false;
  }
  const cause = failure.cause;
  if (cause instanceof SessionUnavailableError) {
    return false;
  }
  if (cause instanceof HttpErrorResponse && cause.url) {
    const path = new URL(cause.url, 'http://origin').pathname;
    return path.endsWith('/api/organizations');
  }
  return true;
}

/**
 * Creates an organization (`POST /api/organizations`); any signed-in user may,
 * and becomes its OWNER. Values are normalized as the API does before they are
 * sent; the API's answer (field `errorCode`s included) stays authoritative.
 *
 * On success it opens the new organization's page. It never changes the
 * active organization (decision B1), and does not reload the memberships,
 * which would select an organization for a user who had none.
 */
@Component({
  selector: 'fp-organization-create-page',
  imports: [
    ButtonModule,
    FieldError,
    InputTextModule,
    PageContainer,
    ReactiveFormsModule,
    RouterLink,
  ],
  templateUrl: './organization-create-page.html',
  styleUrl: './organization-create-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class OrganizationCreatePage {
  private readonly api = inject(OrganizationsApi);
  private readonly router = inject(Router);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly typeOptions = OrganizationTypes.map((type) => ({
    value: type,
    label: ORGANIZATION_TYPE_LABELS[type],
  }));

  protected readonly form = inject(NonNullableFormBuilder).group({
    organizationCode: [
      '',
      [requiredText, normalizableValidator(normalizeOrganizationCode)],
    ],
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

  protected readonly submitting = signal(false);
  /** The organization was created; its page is opening. */
  protected readonly created = signal(false);
  /** A failure not tied to one field (shown above the form). */
  protected readonly failure = signal<ApiErrorDescription | null>(null);
  /** Offer the organization list, to check whether the organization exists. */
  protected readonly checkList = signal(false);
  /** Codes sent in attempts whose outcome is unknown. */
  private readonly uncertainCodes = new Set<string>();
  /** Field errors from the API, until that field is edited. */
  protected readonly serverErrors = signal<
    Partial<Readonly<Record<FieldName, string>>>
  >({});

  protected readonly fieldErrorId = fieldErrorId;

  constructor() {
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
    // Another user signed in (or out) in this tab: what was typed here is
    // not theirs, and an answer still on its way is dropped by the API layer.
    inject(AuthSession)
      .userChanges.pipe(
        map((user) => user?.id ?? null),
        distinctUntilChanged(),
        skip(1),
        takeUntilDestroyed(),
      )
      .subscribe(() => this.resetForm());
  }

  /** Id of an input, for labels and tests. */
  protected inputId(field: FieldName): string {
    return `fp-org-${field}`;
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
    if (this.submitting() || this.created()) {
      return;
    }
    this.failure.set(null);
    this.checkList.set(false);
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      this.focusFirstError();
      return;
    }

    this.submitting.set(true);
    const request = this.toRequest();
    this.api
      .create(request)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (organization) => {
          // The API's normalized organization: open its page.
          this.submitting.set(false);
          this.created.set(true);
          void this.router.navigate(['/organizations', organization.id]);
        },
        error: (cause: unknown) => {
          this.submitting.set(false);
          this.showFailure(describeApiError(cause), request.organizationCode);
        },
      });
  }

  private showFailure(failure: ApiErrorDescription, code: string): void {
    if (failure.kind === 'session-changed') {
      return; // The form was reset for the new user.
    }
    if (createOutcomeUnknown(failure)) {
      this.uncertainCodes.add(code);
      this.checkList.set(true);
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
    if (
      failure.error.errorCode === OrganizationErrorCodes.CodeAlreadyExists &&
      this.uncertainCodes.has(code)
    ) {
      fieldErrors.organizationCode = MAYBE_CREATED_MESSAGE;
      this.checkList.set(true);
    }
    if (Object.keys(fieldErrors).length) {
      this.serverErrors.set(fieldErrors);
      this.failure.set({ ...failure, message: FIELDS_REFUSED_MESSAGE });
      this.focusFirstError();
      return;
    }
    // e.g. a 400 without a known field, 401 (the app goes to sign-in),
    // 403, or 429 / a request never sent: a message, and Retry where safe.
    this.showAlert(failure);
  }

  /**
   * Focus stays on the submit button; the alert is announced and scrolled
   * into view (it sits above the form, out of sight on a phone).
   */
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

  private toRequest(): CreateOrganizationRequest {
    const value = this.form.getRawValue();
    const optional = <T>(input: string, normalize: (s: string) => T) =>
      input.trim() ? normalize(input) : null;
    // The validators passed, so the required values normalize.
    return {
      organizationCode: normalizeOrganizationCode(value.organizationCode) ?? '',
      organizationName: normalizeOrganizationName(value.organizationName) ?? '',
      organizationType:
        normalizeOrganizationType(value.organizationType) ?? 'OTHER',
      taxCode: optional(value.taxCode, normalizeTaxCode),
      email: optional(value.email, normalizeEmail),
      phoneNumber: optional(value.phoneNumber, normalizePhoneNumber),
    };
  }

  private resetForm(): void {
    this.form.reset();
    this.uncertainCodes.clear();
    this.checkList.set(false);
    this.serverErrors.set({});
    this.failure.set(null);
    this.submitting.set(false);
  }

  /** Moves focus to the first field in error, once it is rendered. */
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
