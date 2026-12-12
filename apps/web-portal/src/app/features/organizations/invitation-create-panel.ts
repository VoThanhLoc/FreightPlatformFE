import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  inject,
  Injector,
  input,
  output,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  AbstractControl,
  NonNullableFormBuilder,
  ReactiveFormsModule,
  ValidationErrors,
} from '@angular/forms';
import {
  ApiErrorDescription,
  describeApiError,
  OrganizationsApi,
} from '@freight-platform/api';
import {
  CreatedInvitation,
  InvitationRecipientType,
  Organization,
  OrganizationErrorCodes as E,
  OrganizationRole,
} from '@freight-platform/models';
import { FieldError, fieldErrorId } from '@freight-platform/ui';
import { ButtonModule } from 'primeng/button';
import { InputTextModule } from 'primeng/inputtext';
import {
  defaultRoleAllowed,
  invitationOutcomeUnknown,
  invitationRoleChoices,
  normalizeRecipient,
  toInvitationRequest,
} from './invitation-rules';
import { requiredText } from './organization-fields';
import {
  formatDateTime,
  INVITATION_RECIPIENT_TYPE_LABELS,
  labelOf,
  ORGANIZATION_ROLE_LABELS,
} from './organization-labels';

/** What the page must do after a refused or uncertain create. */
export type InvitationCreateRefusal =
  /** 403 or 422 `Organization.NotActive`: read the permissions again. */
  | 'permissions'
  /** 400 `OrganizationRole.Unknown`: read the organization's roles again. */
  | 'roles'
  /** 404 `Organization.NotFound`: the organization is gone for this user. */
  | 'not-found'
  /** A pending invitation exists, or the outcome is unknown: read the list. */
  | 'list';

export const RECIPIENT_MESSAGES = {
  emailRequired: 'Vui lòng nhập e-mail của người nhận.',
  phoneRequired: 'Vui lòng nhập số điện thoại của người nhận.',
  email: 'E-mail người nhận không hợp lệ.',
  phone:
    'Số điện thoại phải ở dạng quốc tế, ví dụ +84901234567 hoặc 0084 901 234 567.',
  roleRequired: 'Vui lòng chọn ít nhất một vai trò.',
} as const;

/** The request may have created the invitation; its token cannot be read again. */
export const INVITATION_OUTCOME_UNKNOWN_MESSAGE =
  'Không xác nhận được kết quả tạo lời mời. Lời mời có thể đã được tạo, nhưng mã lời mời không thể xem lại. Hãy kiểm tra danh sách lời mời: nếu có lời mời đang chờ cho người nhận này, hãy thu hồi rồi tạo lời mời mới.';

const FIELDS_REFUSED_MESSAGE =
  'Không tạo được lời mời. Vui lòng sửa các mục được đánh dấu.';

type CopyState = 'idle' | 'copied' | 'failed';

/**
 * Creates an invitation (`POST /api/organizations/{id}/invitations`,
 * INVITATION.MANAGE) and shows its result.
 *
 * The result carries the invitation's token: a secret the API returns once
 * and never again (only its hash is stored). It lives in this component's
 * memory only, never in storage, the URL, router state or logs, and is
 * dropped when this panel closes, when another invitation is started, and
 * when the component is destroyed (the page destroys it on leaving, on
 * another organization or user, and on sign-out). Nothing is delivered
 * (`NOT_SENT`): the inviter shares the token themselves.
 *
 * A create whose outcome is unknown is never resent by itself.
 */
@Component({
  selector: 'fp-invitation-create-panel',
  imports: [ButtonModule, FieldError, InputTextModule, ReactiveFormsModule],
  templateUrl: './invitation-create-panel.html',
  styleUrl: './invitation-create-panel.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class InvitationCreatePanel {
  private readonly api = inject(OrganizationsApi);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  private readonly destroyRef = inject(DestroyRef);

  /** The organization as its own `GET /api/organizations/{id}` returned it. */
  readonly organization = input.required<Organization>();
  /** The organization's roles (`GET …/roles`), for their ranks. */
  readonly roles = input.required<readonly OrganizationRole[]>();

  /** An invitation was created (its token stays here). */
  readonly created = output<void>();
  readonly refused = output<InvitationCreateRefusal>();
  readonly closed = output<void>();

  protected readonly typeOptions = (['EMAIL', 'PHONE'] as const).map(
    (type) => ({ value: type, label: INVITATION_RECIPIENT_TYPE_LABELS[type] }),
  );

  protected readonly form = inject(NonNullableFormBuilder).group({
    recipientType: ['EMAIL' as InvitationRecipientType],
    recipient: ['', [requiredText, (c: AbstractControl) => this.format(c)]],
  });
  /** Chosen role codes; none: the API's default (MEMBER). */
  protected readonly chosen = signal<ReadonlySet<string>>(new Set());
  protected readonly submitting = signal(false);
  protected readonly submitted = signal(false);
  /** A failure not tied to one field (shown above the form). */
  protected readonly failure = signal<ApiErrorDescription | null>(null);
  protected readonly serverErrors = signal<{
    recipient?: string;
    roles?: string;
  }>({});
  /** The result, with its one-time token. Memory only. */
  protected readonly result = signal<CreatedInvitation | null>(null);
  protected readonly copy = signal<CopyState>('idle');
  protected readonly fieldErrorId = fieldErrorId;

  protected readonly choices = computed(() =>
    invitationRoleChoices(this.organization(), this.roles()),
  );
  protected readonly defaultAllowed = computed(() =>
    defaultRoleAllowed(this.choices()),
  );
  protected readonly resultView = computed(() => {
    const result = this.result();
    if (!result) {
      return null;
    }
    const invitation = result.invitation;
    return {
      token: result.token,
      notSent: result.delivery === 'NOT_SENT',
      delivery: result.delivery,
      recipient: invitation.recipient,
      recipientType: labelOf(
        INVITATION_RECIPIENT_TYPE_LABELS,
        invitation.recipientType,
      ),
      roleLabels: invitation.roles.map((role) =>
        labelOf(ORGANIZATION_ROLE_LABELS, role),
      ),
      expires: formatDateTime(invitation.expiresAt),
      expiresIso: invitation.expiresAt,
    };
  });

  constructor() {
    this.form.controls.recipientType.valueChanges
      .pipe(takeUntilDestroyed())
      .subscribe(() => {
        this.form.controls.recipient.updateValueAndValidity();
        this.serverErrors.update(({ roles }) => ({ roles }));
      });
    this.form.controls.recipient.valueChanges
      .pipe(takeUntilDestroyed())
      .subscribe(() => this.serverErrors.update(({ roles }) => ({ roles })));
    // The token never outlives this panel.
    this.destroyRef.onDestroy(() => this.result.set(null));
  }

  protected roleLabel(code: string): string {
    return labelOf(ORGANIZATION_ROLE_LABELS, code);
  }

  protected isChosen(code: string): boolean {
    return this.chosen().has(code);
  }

  protected toggleRole(code: string, event: Event): void {
    const checked = (event.target as HTMLInputElement).checked;
    const next = new Set(this.chosen());
    if (checked) {
      next.add(code);
    } else {
      next.delete(code);
    }
    this.chosen.set(next);
    this.serverErrors.update(({ recipient }) => ({ recipient }));
  }

  protected recipientError(): string | null {
    const control = this.form.controls.recipient;
    const email = this.form.controls.recipientType.value === 'EMAIL';
    if ((control.touched || this.submitted()) && control.errors) {
      return control.hasError('required')
        ? email
          ? RECIPIENT_MESSAGES.emailRequired
          : RECIPIENT_MESSAGES.phoneRequired
        : email
          ? RECIPIENT_MESSAGES.email
          : RECIPIENT_MESSAGES.phone;
    }
    return this.serverErrors().recipient ?? null;
  }

  protected rolesError(): string | null {
    if (this.submitted() && !this.rolesValid()) {
      return RECIPIENT_MESSAGES.roleRequired;
    }
    return this.serverErrors().roles ?? null;
  }

  protected submit(): void {
    if (this.submitting() || this.result()) {
      return;
    }
    this.failure.set(null);
    this.submitted.set(true);
    const value = this.form.getRawValue();
    // In the API's order (highest rank first), only roles still offered.
    const roles = this.choices()
      .map((role) => role.code)
      .filter((code) => this.chosen().has(code));
    const request =
      this.form.valid && this.rolesValid()
        ? toInvitationRequest(value.recipientType, value.recipient, roles)
        : null;
    if (!request) {
      this.form.markAllAsTouched();
      this.focus(
        this.recipientError() ? '#fp-invite-recipient' : '.roles input',
      );
      return;
    }
    this.submitting.set(true);
    this.api
      .createInvitation(this.organization().id, request)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (created) => {
          this.submitting.set(false);
          this.result.set(created);
          this.copy.set('idle');
          this.created.emit();
          this.focus('#fp-invite-token');
        },
        error: (cause: unknown) => {
          this.submitting.set(false);
          this.showFailure(describeApiError(cause));
        },
      });
  }

  /** Starts another invitation: the previous token is dropped. */
  protected again(): void {
    this.result.set(null);
    this.copy.set('idle');
    this.form.reset();
    this.chosen.set(new Set());
    this.submitted.set(false);
    this.failure.set(null);
    this.serverErrors.set({});
    this.focus('#fp-invite-recipient');
  }

  protected close(): void {
    if (this.submitting()) {
      return;
    }
    this.result.set(null);
    this.closed.emit();
  }

  /** Copies the token at the user's request; it is never logged. */
  protected copyToken(): void {
    const token = this.result()?.token;
    const clipboard =
      typeof navigator === 'undefined' ? undefined : navigator.clipboard;
    if (!token || !clipboard) {
      this.copy.set('failed');
      return;
    }
    clipboard.writeText(token).then(
      () => this.copy.set(this.result()?.token === token ? 'copied' : 'idle'),
      () => this.copy.set('failed'),
    );
  }

  /** Selects the whole token (for copying by hand). */
  protected selectToken(event: Event): void {
    (event.target as HTMLInputElement).select();
  }

  private rolesValid(): boolean {
    return this.chosen().size > 0 || this.defaultAllowed();
  }

  private format(control: AbstractControl): ValidationErrors | null {
    const value = (control.value as string) ?? '';
    const type = control.parent?.get('recipientType')?.value as
      InvitationRecipientType | undefined;
    return !value.trim() || !type || normalizeRecipient(type, value) !== null
      ? null
      : { format: true };
  }

  private showFailure(failure: ApiErrorDescription): void {
    switch (failure.kind) {
      // The page resets for the new user, or the app goes to sign-in.
      case 'session-changed':
      case 'unauthenticated':
        return;
    }
    if (invitationOutcomeUnknown(failure)) {
      this.failure.set({
        ...failure,
        message: INVITATION_OUTCOME_UNKNOWN_MESSAGE,
        retryable: false,
      });
      this.refused.emit('list');
      return;
    }
    const code = failure.error.errorCode;
    switch (code) {
      case E.InvitationRecipientRequired:
      case E.InvitationRecipientEmailInvalid:
      case E.InvitationRecipientPhoneInvalid:
      case E.InvitationAlreadyPending:
        this.fieldsRefused(failure, { recipient: failure.message });
        if (code === E.InvitationAlreadyPending) {
          this.refused.emit('list');
        }
        return;
      case E.RoleUnknown:
      case E.RoleNotGrantable:
        this.fieldsRefused(failure, { roles: failure.message });
        this.refused.emit(code === E.RoleUnknown ? 'roles' : 'permissions');
        return;
      case E.NotFound:
        this.refused.emit('not-found');
        return;
    }
    // 403 Organization.Forbidden, 422 Organization.NotActive: the
    // permissions shown were out of date. Anything else (a 400 without a
    // known code, 409, 429, a request never sent): a message, and Retry only
    // where the API certainly did nothing.
    this.failure.set(failure);
    if (failure.kind === 'forbidden' || code === E.NotActive) {
      this.refused.emit('permissions');
    }
    this.focus('.alert');
  }

  private fieldsRefused(
    failure: ApiErrorDescription,
    errors: { recipient?: string; roles?: string },
  ): void {
    this.serverErrors.set(errors);
    this.failure.set({ ...failure, message: FIELDS_REFUSED_MESSAGE });
    this.focus(errors.recipient ? '#fp-invite-recipient' : '.roles input');
  }

  private focus(selector: string): void {
    afterNextRender(
      () => {
        const element =
          this.host.nativeElement.querySelector<HTMLElement>(selector);
        element?.focus();
        element?.scrollIntoView?.({ block: 'nearest' });
      },
      { injector: this.injector },
    );
  }
}
