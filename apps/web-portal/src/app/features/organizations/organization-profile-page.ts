import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import {
  ApiErrorDescription,
  describeApiError,
  OrganizationsApi,
} from '@freight-platform/api';
import { AuthSession, OrganizationContext } from '@freight-platform/auth';
import {
  Organization,
  OrganizationPermissions,
} from '@freight-platform/models';
import { AccessControl } from '@freight-platform/permissions';
import {
  bindBreadcrumbLabel,
  EmptyState,
  ErrorState,
  LoadingState,
  PageContainer,
  StatusTag,
} from '@freight-platform/ui';
import { ButtonModule } from 'primeng/button';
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
} from 'rxjs';
import {
  labelOf,
  ORGANIZATION_PERMISSION_LABELS,
  ORGANIZATION_ROLE_LABELS,
  ORGANIZATION_STATUS_LABELS,
  ORGANIZATION_TYPE_LABELS,
} from './organization-labels';
import { OrganizationTabs } from './organization-tabs';

/** Static heading while the organization is not (yet) known. */
export const PROFILE_HEADING = 'Hồ sơ tổ chức';

// Intl rather than DatePipe, which would add Angular's locale data and the
// pipe to the bundle; the browser's time zone, Vietnamese format.
const DATE_FORMAT = new Intl.DateTimeFormat('vi-VN', {
  dateStyle: 'medium',
  timeStyle: 'short',
});

export function formatProfileDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : DATE_FORMAT.format(date);
}

/** Why a suspended or closed organization cannot be changed (API: 422 `Organization.NotActive`). */
const STATUS_NOTICES: Readonly<Record<string, string>> = {
  SUSPENDED:
    'Tổ chức đang bị tạm ngưng. Bạn vẫn xem được thông tin nhưng không thể thay đổi tổ chức trong thời gian này.',
  CLOSED: 'Tổ chức đã đóng. Thông tin chỉ còn để xem và không thể thay đổi.',
};

type ProfileState =
  /** Nobody is signed in (e.g. while sign-out finishes): nothing is shown. */
  | { readonly kind: 'signed-out' }
  | { readonly kind: 'loading' }
  | { readonly kind: 'loaded'; readonly organization: Organization }
  /** 404: no such organization, or no active membership (indistinguishable). */
  | { readonly kind: 'not-found' }
  | { readonly kind: 'failed'; readonly failure: ApiErrorDescription };

interface ProfileField {
  readonly label: string;
  readonly value: string | null;
  readonly href?: string;
  readonly code?: boolean;
}

/**
 * One organization's profile (`GET /api/organizations/{id}`) and the signed-in
 * user's membership in it. Every decision uses that response's own
 * `membership` (decision B1): the active organization is only compared with,
 * never used for access, and viewing a profile never changes it.
 *
 * A new id, user or retry cancels the request in flight, and the previous
 * organization is cleared at once, so another organization's (or another
 * user's) data can never show under this URL.
 */
@Component({
  selector: 'fp-organization-profile-page',
  imports: [
    ButtonModule,
    EmptyState,
    ErrorState,
    LoadingState,
    OrganizationTabs,
    PageContainer,
    RouterLink,
    StatusTag,
  ],
  templateUrl: './organization-profile-page.html',
  styleUrl: './organization-profile-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class OrganizationProfilePage {
  private readonly api = inject(OrganizationsApi);
  private readonly access = inject(AccessControl);
  private readonly organizationContext = inject(OrganizationContext);
  private readonly route = inject(ActivatedRoute);

  protected readonly state = signal<ProfileState>({ kind: 'loading' });
  private readonly retries = new Subject<void>();

  protected readonly organization = computed(() => {
    const state = this.state();
    return state.kind === 'loaded' ? state.organization : null;
  });
  protected readonly failure = computed(() => {
    const state = this.state();
    return state.kind === 'failed' ? state.failure : null;
  });

  protected readonly heading = computed(
    () => this.organization()?.organizationName ?? PROFILE_HEADING,
  );

  protected readonly view = computed(() => {
    const organization = this.organization();
    if (!organization) {
      return null;
    }
    const empty = 'Chưa cập nhật';
    return {
      status: organization.status,
      statusLabel: labelOf(ORGANIZATION_STATUS_LABELS, organization.status),
      statusNotice: STATUS_NOTICES[organization.status] ?? null,
      isActive:
        organization.id === this.organizationContext.activeOrganization()?.id,
      // Editing needs ORGANIZATION.UPDATE in this membership and an active
      // organization (else the API answers 403 / 422). The API decides.
      canEdit:
        organization.status === 'ACTIVE' &&
        this.access.canFor(organization, {
          organizationPermissions: [OrganizationPermissions.OrganizationUpdate],
        }),
      editLink: ['/organizations', organization.id, 'edit'],
      // One's own membership is always readable (GetMemberHandler).
      ownMemberLink: [
        '/organizations',
        organization.id,
        'members',
        organization.membership.memberId,
      ],
      general: [
        {
          label: 'Mã tổ chức',
          value: organization.organizationCode,
          code: true,
        },
        {
          label: 'Loại tổ chức',
          value: labelOf(
            ORGANIZATION_TYPE_LABELS,
            organization.organizationType,
          ),
        },
        { label: 'Mã số thuế', value: organization.taxCode, code: true },
        { label: 'Ngày tạo', value: formatProfileDate(organization.createdAt) },
        {
          label: 'Cập nhật lần cuối',
          value: formatProfileDate(organization.updatedAt),
        },
      ] satisfies ProfileField[],
      contact: [
        {
          label: 'E-mail',
          value: organization.email,
          href: organization.email ? `mailto:${organization.email}` : undefined,
        },
        {
          label: 'Số điện thoại',
          value: organization.phoneNumber,
          href: organization.phoneNumber
            ? `tel:${organization.phoneNumber}`
            : undefined,
        },
      ] satisfies ProfileField[],
      empty,
      roles: organization.membership.roles.map((role) =>
        labelOf(ORGANIZATION_ROLE_LABELS, role),
      ),
      // What this membership allows here, decided from this response only.
      // Unknown codes grant nothing and are not listed.
      permissions: Object.entries(ORGANIZATION_PERMISSION_LABELS)
        .filter(([permission]) =>
          this.access.canFor(organization, {
            organizationPermissions: [permission],
          }),
        )
        .map(([permission, label]) => ({ permission, label })),
    };
  });

  constructor() {
    bindBreadcrumbLabel(() => this.organization()?.organizationName);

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
        switchMap(([organizationId, userId]) =>
          userId
            ? this.load(organizationId)
            : of<ProfileState>({ kind: 'signed-out' }),
        ),
        takeUntilDestroyed(),
      )
      .subscribe((state) => this.state.set(state));
  }

  protected retry(): void {
    this.retries.next();
  }

  private load(organizationId: string): Observable<ProfileState> {
    return this.api.get(organizationId).pipe(
      map((organization): ProfileState => ({ kind: 'loaded', organization })),
      catchError((cause: unknown) => {
        const failure = describeApiError(cause);
        switch (failure.kind) {
          // The session moved on: the new user's profile is loaded (or the
          // app goes to the login page); never show this answer.
          case 'session-changed':
          case 'unauthenticated':
            return EMPTY;
          case 'not-found':
            return of<ProfileState>({ kind: 'not-found' });
          default:
            return of<ProfileState>({ kind: 'failed', failure });
        }
      }),
      startWith<ProfileState>({ kind: 'loading' }),
    );
  }
}
