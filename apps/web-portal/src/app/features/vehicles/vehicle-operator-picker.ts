import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  model,
  signal,
} from '@angular/core';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import {
  ApiErrorDescription,
  describeApiError,
  PartyLookupsApi,
} from '@freight-platform/api';
import { AuthSession } from '@freight-platform/auth';
import {
  ORGANIZATION_DIRECTORY_SEARCH_MAX_LENGTH,
  ORGANIZATION_DIRECTORY_SEARCH_MIN_LENGTH,
  OrganizationLookup,
  OrganizationType,
  OrganizationTypes,
  PagedResult,
  PartyLookupErrorCodes,
  UserLookup,
  VehiclePartyType,
} from '@freight-platform/models';
import { FieldError, fieldErrorId } from '@freight-platform/ui';
import { ButtonModule } from 'primeng/button';
import {
  catchError,
  combineLatest,
  distinctUntilChanged,
  EMPTY,
  map,
  Observable,
  of,
  skip,
  startWith,
  Subject,
  switchMap,
} from 'rxjs';
import {
  EMAIL_MAX_LENGTH,
  normalizeEmail,
  normalizePhoneNumber,
  ORGANIZATION_FIELD_MESSAGES,
  PHONE_INPUT_MAX_LENGTH,
} from '../organizations/organization-fields';
import {
  labelOf,
  ORGANIZATION_TYPE_LABELS,
} from '../organizations/organization-labels';
import {
  isOwnerParty,
  VehicleOperatorSelection,
  VehiclePartyRef,
} from './vehicle-agreement-operator';

/** Messages of the `errorCode`s the two lookups can answer with. */
export const VEHICLE_OPERATOR_LOOKUP_MESSAGES: Readonly<
  Record<string, string>
> = {
  'Vehicle.NotFound':
    'Không tìm thấy phương tiện hoặc bạn không còn quyền truy cập.',
  'Vehicle.Forbidden':
    'Bạn không có quyền chọn bên khai thác cho phương tiện này.',
  'Vehicle.PartyNotActive':
    'Bên quản lý phương tiện hiện không hoạt động nên chưa thể tìm bên khai thác.',
  [PartyLookupErrorCodes.UserLookupIdentifierInvalid]:
    'E-mail hoặc số điện thoại không hợp lệ.',
  [PartyLookupErrorCodes.DirectorySearchInvalid]:
    'Nội dung tìm kiếm phải dài từ 2 đến 100 ký tự.',
  [PartyLookupErrorCodes.OrganizationTypeInvalid]: 'Loại tổ chức không hợp lệ.',
  [PartyLookupErrorCodes.PagingInvalid]: 'Trang kết quả không hợp lệ.',
  [PartyLookupErrorCodes.ContextInvalid]: 'Yêu cầu tìm kiếm không hợp lệ.',
};

export const VEHICLE_OPERATOR_PICKER_MESSAGES = {
  emailRequired: 'Vui lòng nhập e-mail.',
  phoneRequired: 'Vui lòng nhập số điện thoại.',
  email: ORGANIZATION_FIELD_MESSAGES.email,
  phoneNumber: ORGANIZATION_FIELD_MESSAGES.phoneNumber,
  search: `Vui lòng nhập từ ${ORGANIZATION_DIRECTORY_SEARCH_MIN_LENGTH} đến ${ORGANIZATION_DIRECTORY_SEARCH_MAX_LENGTH} ký tự.`,
  userNotFound:
    'Không tìm thấy người dùng đang hoạt động với thông tin này. Hãy kiểm tra lại e-mail hoặc số điện thoại.',
  noOrganizations:
    'Không có tổ chức đang hoạt động nào khớp với nội dung tìm kiếm.',
  ownerNote: 'Chủ sở hữu hiện tại · không thể chọn làm bên khai thác',
} as const;

export type UserIdentifierKind = 'email' | 'phone';

/** A search to run, with its context at the time it was asked for. */
type Search =
  | {
      readonly kind: 'user';
      readonly vehicleId: string;
      readonly identifier: UserIdentifierKind;
      readonly value: string;
    }
  | {
      readonly kind: 'organization';
      readonly vehicleId: string;
      readonly search: string;
      readonly type: OrganizationType | null;
      readonly page: number;
    };

type SearchState =
  | { readonly kind: 'idle' }
  /** `previous`: the page on screen while another page of the same search loads. */
  | {
      readonly kind: 'loading';
      readonly previous: PagedResult<OrganizationLookup> | null;
    }
  | { readonly kind: 'user'; readonly user: UserLookup }
  | { readonly kind: 'user-not-found' }
  | {
      readonly kind: 'organizations';
      readonly search: Extract<Search, { kind: 'organization' }>;
      readonly result: PagedResult<OrganizationLookup>;
    }
  | {
      readonly kind: 'failed';
      readonly failure: ApiErrorDescription;
      readonly search: Search;
    };

/**
 * Chooses the operator of an operating agreement: a user found by exact
 * e-mail or E.164 phone (`GET /api/identity/user-lookup`), or an active
 * organization found by code prefix or name (`GET /api/organization-directory`),
 * both in the context of `vehicleId`. Nobody types or sees an id: the
 * selection (`selection`) is always a lookup result.
 *
 * - Searches run only on request (button or Enter), never while typing: the
 *   two lookups share a small rate limit (30 a minute).
 * - A newer search, another vehicle, another user or signing out cancels the
 *   search in flight and drops its answer; another vehicle or user also
 *   clears the selection, which belonged to the previous context.
 * - The current verified owner (`owner`) is marked and cannot be chosen: the
 *   API refuses it as operator of anything but `OWNER_OPERATED`
 *   (422 `Agreement.OperatorInvalid`).
 * - Whether the caller may look anyone up is the API's decision (403/404/422
 *   of the vehicle context), never inferred from roles or the relation.
 *
 * No `<form>` element: the picker is meant to sit inside the create form.
 */
@Component({
  selector: 'fp-vehicle-operator-picker',
  imports: [ButtonModule, FieldError],
  templateUrl: './vehicle-operator-picker.html',
  styleUrl: './vehicle-operator-picker.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class VehicleOperatorPicker {
  private readonly api = inject(PartyLookupsApi);
  private static nextId = 0;

  readonly vehicleId = input.required<string>();
  /** The vehicle's current verified owner, when known. */
  readonly owner = input<VehiclePartyRef | null>(null);
  /** The chosen operator; `null` until one is chosen. */
  readonly selection = model<VehicleOperatorSelection | null>(null);

  protected readonly ids = (() => {
    const prefix = `fp-operator-${VehicleOperatorPicker.nextId++}`;
    return {
      type: `${prefix}-type`,
      identifierKind: `${prefix}-identifier-kind`,
      identifier: `${prefix}-identifier`,
      search: `${prefix}-search`,
      organizationType: `${prefix}-organization-type`,
      results: `${prefix}-results`,
    };
  })();
  protected readonly fieldErrorId = fieldErrorId;
  protected readonly messages = VEHICLE_OPERATOR_PICKER_MESSAGES;
  protected readonly organizationTypes = OrganizationTypes.map((value) => ({
    value,
    label: labelOf(ORGANIZATION_TYPE_LABELS, value),
  }));
  protected readonly typeLabel = (type: string) =>
    labelOf(ORGANIZATION_TYPE_LABELS, type);

  protected readonly operatorType = signal<VehiclePartyType>('USER');
  protected readonly identifierKind = signal<UserIdentifierKind>('email');
  protected readonly identifier = signal('');
  protected readonly searchText = signal('');
  protected readonly organizationType = signal<OrganizationType | null>(null);
  /** The input's own problem, found before any request. */
  protected readonly inputError = signal<string | null>(null);
  /** Searching again while an operator is chosen (`Đổi`). */
  protected readonly changing = signal(false);
  protected readonly state = signal<SearchState>({ kind: 'idle' });

  protected readonly searching = computed(
    () => this.selection() === null || this.changing(),
  );
  protected readonly busy = computed(() => this.state().kind === 'loading');
  protected readonly maxLength = computed(() =>
    this.identifierKind() === 'email'
      ? EMAIL_MAX_LENGTH
      : PHONE_INPUT_MAX_LENGTH,
  );
  protected readonly failure = computed(() => {
    const state = this.state();
    return state.kind === 'failed' ? state.failure : null;
  });
  protected readonly foundUser = computed(() => {
    const state = this.state();
    if (state.kind !== 'user') {
      return null;
    }
    return {
      ...state.user,
      owner: isOwnerParty(this.owner(), { type: 'USER', id: state.user.id }),
    };
  });
  /** The organizations on screen: the answer, or the previous page while loading. */
  protected readonly organizations = computed(() => {
    const state = this.state();
    const result =
      state.kind === 'organizations'
        ? state.result
        : state.kind === 'loading'
          ? state.previous
          : null;
    if (!result) {
      return null;
    }
    return {
      ...result,
      items: result.items.map((organization) => ({
        ...organization,
        typeLabel: this.typeLabel(organization.organizationType),
        owner: isOwnerParty(this.owner(), {
          type: 'ORGANIZATION',
          id: organization.id,
        }),
      })),
    };
  });
  protected readonly selected = computed(() => {
    const selection = this.selection();
    if (!selection) {
      return null;
    }
    return selection.type === 'USER'
      ? { type: 'Cá nhân', name: selection.fullName, detail: null }
      : {
          type: 'Tổ chức',
          name: selection.organizationName,
          detail: `${selection.organizationCode} · ${this.typeLabel(
            selection.organizationType,
          )}`,
        };
  });

  private readonly searches = new Subject<Search | null>();
  /** The search the shown organizations answer (for its other pages). */
  private shownSearch: Extract<Search, { kind: 'organization' }> | null = null;

  constructor() {
    this.searches
      .pipe(
        switchMap((search) =>
          search ? this.run(search) : of<SearchState>({ kind: 'idle' }),
        ),
        takeUntilDestroyed(),
      )
      .subscribe((state) => this.state.set(state));

    // Another vehicle or user (or signing out): nothing of the previous
    // context stays, the chosen operator included.
    combineLatest([
      toObservable(this.vehicleId).pipe(distinctUntilChanged()),
      inject(AuthSession).userChanges.pipe(
        map((user) => user?.id ?? null),
        distinctUntilChanged(),
      ),
    ])
      .pipe(skip(1), takeUntilDestroyed())
      .subscribe(() => this.reset());
  }

  protected chooseOperatorType(type: VehiclePartyType): void {
    if (type !== this.operatorType()) {
      this.operatorType.set(type);
      this.clearSearch();
    }
  }

  protected chooseIdentifierKind(event: Event): void {
    const value = (event.target as HTMLSelectElement).value;
    this.identifierKind.set(value === 'phone' ? 'phone' : 'email');
    this.clearSearch();
  }

  protected typeIdentifier(event: Event): void {
    this.identifier.set((event.target as HTMLInputElement).value);
    this.inputError.set(null);
  }

  protected typeSearch(event: Event): void {
    this.searchText.set((event.target as HTMLInputElement).value);
    this.inputError.set(null);
  }

  protected chooseOrganizationType(event: Event): void {
    const value = (event.target as HTMLSelectElement).value;
    this.organizationType.set(
      OrganizationTypes.find((type) => type === value) ?? null,
    );
  }

  /** Enter in a search input searches (and never submits a host form). */
  protected searchOnEnter(event: Event): void {
    event.preventDefault();
    this.search();
  }

  protected search(): void {
    if (this.operatorType() === 'USER') {
      this.searchUser();
    } else {
      this.searchOrganizations(1);
    }
  }

  protected goToPage(page: number): void {
    const search = this.shownSearch;
    if (!search || this.busy() || page === search.page) {
      return;
    }
    this.searches.next({ ...search, page });
  }

  /** Searches again what failed (a read: safe to repeat on request). */
  protected retry(): void {
    const state = this.state();
    if (state.kind === 'failed') {
      this.searches.next(state.search);
    }
  }

  protected pickUser(user: UserLookup): void {
    if (isOwnerParty(this.owner(), { type: 'USER', id: user.id })) {
      return;
    }
    this.select({ type: 'USER', userId: user.id, fullName: user.fullName });
  }

  protected pickOrganization(organization: OrganizationLookup): void {
    if (
      isOwnerParty(this.owner(), {
        type: 'ORGANIZATION',
        id: organization.id,
      })
    ) {
      return;
    }
    this.select({
      type: 'ORGANIZATION',
      organizationId: organization.id,
      organizationCode: organization.organizationCode,
      organizationName: organization.organizationName,
      organizationType: organization.organizationType,
    });
  }

  /** Searches for another operator; the current one stays until replaced. */
  protected change(): void {
    this.changing.set(true);
  }

  protected keepCurrent(): void {
    this.changing.set(false);
    this.clearSearch();
  }

  protected clearSelection(): void {
    this.selection.set(null);
    this.changing.set(false);
  }

  private searchUser(): void {
    const kind = this.identifierKind();
    const raw = this.identifier();
    const messages = VEHICLE_OPERATOR_PICKER_MESSAGES;
    if (!raw.trim()) {
      this.inputError.set(
        kind === 'email' ? messages.emailRequired : messages.phoneRequired,
      );
      return;
    }
    const value =
      kind === 'email' ? normalizeEmail(raw) : normalizePhoneNumber(raw);
    if (!value) {
      this.inputError.set(
        kind === 'email' ? messages.email : messages.phoneNumber,
      );
      return;
    }
    this.inputError.set(null);
    this.searches.next({
      kind: 'user',
      vehicleId: this.vehicleId(),
      identifier: kind,
      value,
    });
  }

  private searchOrganizations(page: number): void {
    const search = this.searchText().trim();
    if (
      search.length < ORGANIZATION_DIRECTORY_SEARCH_MIN_LENGTH ||
      search.length > ORGANIZATION_DIRECTORY_SEARCH_MAX_LENGTH
    ) {
      this.inputError.set(VEHICLE_OPERATOR_PICKER_MESSAGES.search);
      return;
    }
    this.inputError.set(null);
    this.searches.next({
      kind: 'organization',
      vehicleId: this.vehicleId(),
      search,
      type: this.organizationType(),
      page,
    });
  }

  private run(search: Search): Observable<SearchState> {
    if (search.kind === 'user') {
      this.shownSearch = null;
      const lookup =
        search.identifier === 'email'
          ? { vehicleId: search.vehicleId, email: search.value }
          : { vehicleId: search.vehicleId, phoneNumber: search.value };
      return this.api.lookupUser(lookup).pipe(
        map((user): SearchState => ({ kind: 'user', user })),
        catchError((cause: unknown) => this.failed(cause, search)),
        startWith<SearchState>({ kind: 'loading', previous: null }),
      );
    }
    // Only another page of the same search stays on screen while loading.
    const shown = this.shownSearch;
    const samePages =
      shown !== null &&
      shown.vehicleId === search.vehicleId &&
      shown.search === search.search &&
      shown.type === search.type;
    const state = this.state();
    const previous =
      samePages && state.kind === 'organizations' ? state.result : null;
    this.shownSearch = search;
    return this.api
      .searchOrganizations({
        vehicleId: search.vehicleId,
        search: search.search,
        type: search.type ?? undefined,
        page: search.page > 1 ? search.page : undefined,
      })
      .pipe(
        map((result): SearchState => ({
          kind: 'organizations',
          search,
          result,
        })),
        catchError((cause: unknown) => this.failed(cause, search)),
        startWith<SearchState>({ kind: 'loading', previous }),
      );
  }

  private failed(cause: unknown, search: Search): Observable<SearchState> {
    const failure = describeApiError(cause, {
      messages: VEHICLE_OPERATOR_LOOKUP_MESSAGES,
    });
    switch (failure.kind) {
      // The session moved on: the context resets (or the app goes to the
      // login page); never show this answer.
      case 'session-changed':
      case 'unauthenticated':
        return EMPTY;
      case 'not-found':
        // No active user with this identifier (unknown and suspended look
        // the same); `Vehicle.NotFound` is the vehicle's, not the search's.
        if (failure.error.errorCode === PartyLookupErrorCodes.UserNotFound) {
          return of<SearchState>({ kind: 'user-not-found' });
        }
        return of<SearchState>({ kind: 'failed', failure, search });
      default:
        return of<SearchState>({ kind: 'failed', failure, search });
    }
  }

  private select(selection: VehicleOperatorSelection): void {
    this.selection.set(selection);
    this.changing.set(false);
    this.clearSearch();
  }

  private clearSearch(): void {
    this.searches.next(null);
    this.shownSearch = null;
    this.inputError.set(null);
  }

  private reset(): void {
    this.clearSearch();
    this.selection.set(null);
    this.changing.set(false);
    this.identifier.set('');
    this.searchText.set('');
  }
}
