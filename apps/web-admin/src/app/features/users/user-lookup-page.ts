import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormControl, ReactiveFormsModule, Validators } from '@angular/forms';
import { describeApiError, IdentityUsersApi } from '@freight-platform/api';
import { AuthSession } from '@freight-platform/auth';
import { UserAccount } from '@freight-platform/models';
import {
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
import { distinctUntilChanged, map, skip, Subscription } from 'rxjs';

/** A user id as the API's `{userId:guid}` route accepts it. */
const USER_ID_PATTERN =
  /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

// Intl rather than DatePipe: the pipe's module would join the initial bundle.
// Same format as DatePipe 'medium' in the app's en-US locale (Intl may put a
// narrow no-break space before AM/PM).
const DATE_FORMAT = new Intl.DateTimeFormat('en-US', {
  dateStyle: 'medium',
  timeStyle: 'medium',
});

export const USER_ID_FORMAT_MESSAGE =
  'Enter a user ID such as 0193a8c0-0000-7000-8000-0000000000a1.';

export type LookupState =
  | { readonly kind: 'idle' }
  | { readonly kind: 'loading'; readonly userId: string }
  | { readonly kind: 'found'; readonly user: UserAccount }
  | { readonly kind: 'not-found'; readonly userId: string }
  | { readonly kind: 'forbidden' }
  | { readonly kind: 'rejected' }
  | {
      readonly kind: 'rate-limited';
      readonly userId: string;
      readonly retryAfterSeconds: number | null;
    }
  | {
      readonly kind: 'failed';
      readonly userId: string;
      readonly traceId: string | null;
    };

/**
 * Looks up one account by its id (`GET /api/identity/users/{userId}`) and
 * shows the `UserDto` the API returns, read-only. Requires the platform
 * permission `IDENTITY.USER.READ` (route guard; the API checks it again).
 *
 * Only the latest lookup counts: a new search cancels the previous one and
 * clears its result first, and a change of signed-in user drops everything.
 */
@Component({
  selector: 'fpa-user-lookup-page',
  imports: [
    ButtonModule,
    EmptyState,
    ErrorState,
    FieldError,
    InputTextModule,
    LoadingState,
    PageContainer,
    ReactiveFormsModule,
    StatusTag,
  ],
  templateUrl: './user-lookup-page.html',
  styleUrl: './user-lookup-page.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class UserLookupPage {
  private readonly api = inject(IdentityUsersApi);
  private readonly destroyRef = inject(DestroyRef);

  protected readonly fieldId = 'fpa-user-id';
  protected readonly fieldErrorId = fieldErrorId(this.fieldId);
  protected readonly userId = new FormControl('', {
    nonNullable: true,
    validators: [Validators.required, Validators.pattern(USER_ID_PATTERN)],
  });
  private readonly submitted = signal(false);
  private readonly inputVersion = signal(0);

  protected readonly state = signal<LookupState>({ kind: 'idle' });
  protected readonly loading = computed(() => this.state().kind === 'loading');
  protected readonly foundUser = computed(() => {
    const state = this.state();
    return state.kind === 'found' ? state.user : null;
  });
  protected readonly rateLimitMessage = computed(() => {
    const state = this.state();
    if (state.kind !== 'rate-limited') {
      return null;
    }
    return state.retryAfterSeconds
      ? `Too many requests. Try again in ${state.retryAfterSeconds} seconds.`
      : 'Too many requests. Try again in a moment.';
  });
  protected readonly failureTraceId = computed(() => {
    const state = this.state();
    return state.kind === 'failed' ? state.traceId : null;
  });
  protected readonly userIdError = computed(() => {
    this.inputVersion();
    return this.submitted() && this.userId.invalid
      ? USER_ID_FORMAT_MESSAGE
      : null;
  });

  private request: Subscription | null = null;

  protected formatDate(value: string): string {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? value : DATE_FORMAT.format(date);
  }

  constructor() {
    this.userId.valueChanges
      .pipe(takeUntilDestroyed())
      .subscribe(() => this.inputVersion.update((v) => v + 1));

    // A result belongs to the administrator who asked for it.
    inject(AuthSession)
      .userChanges.pipe(
        map((user) => user?.id ?? null),
        distinctUntilChanged(),
        skip(1),
        takeUntilDestroyed(),
      )
      .subscribe(() => this.reset());

    this.destroyRef.onDestroy(() => this.request?.unsubscribe());
  }

  protected search(event?: Event): void {
    // No NgForm here: keep the browser from submitting the form itself.
    event?.preventDefault();
    this.submitted.set(true);
    this.inputVersion.update((v) => v + 1);
    if (this.userId.invalid) {
      return;
    }
    this.lookUp(this.userId.value.trim());
  }

  /** Repeats the last lookup (after a failure or rate limit). */
  protected retry(): void {
    const state = this.state();
    if (state.kind === 'failed' || state.kind === 'rate-limited') {
      this.lookUp(state.userId);
    }
  }

  private lookUp(userId: string): void {
    this.request?.unsubscribe();
    // Never show the previous result next to a new question.
    this.state.set({ kind: 'loading', userId });
    this.request = this.api.getUser(userId).subscribe({
      next: (user) => this.state.set({ kind: 'found', user }),
      error: (error: unknown) => this.state.set(this.failure(userId, error)),
    });
  }

  private failure(userId: string, cause: unknown): LookupState {
    const { kind, error } = describeApiError(cause);
    switch (kind) {
      case 'session-changed':
      case 'unauthenticated':
        // The session moved on; the app takes the user where they belong.
        return { kind: 'idle' };
      case 'not-found':
        return { kind: 'not-found', userId };
      case 'forbidden':
        return { kind: 'forbidden' };
      case 'validation':
        return { kind: 'rejected' };
      case 'rate-limited':
        return {
          kind: 'rate-limited',
          userId,
          retryAfterSeconds: error.retryAfterSeconds,
        };
      default:
        return { kind: 'failed', userId, traceId: error.traceId };
    }
  }

  private reset(): void {
    this.request?.unsubscribe();
    this.request = null;
    this.state.set({ kind: 'idle' });
    this.userId.reset('');
    this.submitted.set(false);
  }
}
