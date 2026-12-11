import {
  DestroyRef,
  DOCUMENT,
  inject,
  Injectable,
  InjectionToken,
} from '@angular/core';
import { Observable, Subject } from 'rxjs';

/** Name of the channel shared by every Portal and Admin tab of the origin. */
export const SESSION_EVENTS_CHANNEL_NAME = 'freight-platform.session';

/**
 * - `SIGNED_IN`: a tab signed in; the browser's session may now be another one.
 * - `SIGNED_OUT`: a tab's sign-out was confirmed by the API.
 * - `SESSION_ENDED`: the API confirmed that the browser holds no valid session
 *   (refresh-token answered 401, or the cookie stayed stale).
 * - `USER_CHANGED`: a tab's refresh found another user than it had shown
 *   (a sign-in that this tab was not told about).
 */
export type SessionEventType =
  'SIGNED_IN' | 'SIGNED_OUT' | 'SESSION_ENDED' | 'USER_CHANGED';

/**
 * A session notification between tabs. It carries no token, cookie, session
 * id, user id or claim, and is never proof of authentication: a tab that
 * needs a session asks the API through the refresh cookie.
 */
export interface SessionEvent {
  /** Format version (2: ordered by `seq`; version 1 messages are dropped). */
  readonly v: 2;
  readonly type: SessionEventType;
  /** Random id of this event, for dropping duplicates. */
  readonly id: string;
  /** Random id of the sending tab (not of the user or session). */
  readonly sender: string;
  /**
   * Position of the change in the origin-wide order (`SessionSequence`),
   * allocated under the auth lock: a tab ignores an event whose number is not
   * above the highest it already knows.
   */
  readonly seq: number;
}

/** The part of `BroadcastChannel` the session events use. */
export interface SessionEventsChannel {
  postMessage(message: unknown): void;
  onmessage: ((event: MessageEvent) => void) | null;
  close(): void;
}

/** Opens the channel, or returns `null` where `BroadcastChannel` is unavailable. */
export const SESSION_EVENTS_CHANNEL = new InjectionToken<
  (name: string) => SessionEventsChannel | null
>('SESSION_EVENTS_CHANNEL', {
  providedIn: 'root',
  factory: () => {
    const window = inject(DOCUMENT).defaultView;
    return (name) => {
      try {
        const Channel = window?.BroadcastChannel;
        return typeof Channel === 'function' ? new Channel(name) : null;
      } catch {
        return null;
      }
    };
  },
});

const EVENT_TYPES: readonly string[] = [
  'SIGNED_IN',
  'SIGNED_OUT',
  'SESSION_ENDED',
  'USER_CHANGED',
];
const EVENT_KEYS = ['id', 'sender', 'seq', 'type', 'v'];
const ID_PATTERN = /^[A-Za-z0-9-]{1,64}$/;
/** Ids of this many recent events are remembered to drop duplicates. */
const REMEMBERED_EVENTS = 200;

/** Whether `data` is exactly a well-formed `SessionEvent` (nothing more). */
export function isSessionEvent(data: unknown): data is SessionEvent {
  if (typeof data !== 'object' || data === null || Array.isArray(data)) {
    return false;
  }
  const keys = Object.keys(data).sort();
  if (
    keys.length !== EVENT_KEYS.length ||
    keys.some((key, index) => key !== EVENT_KEYS[index])
  ) {
    return false;
  }
  const event = data as Record<string, unknown>;
  return (
    event['v'] === 2 &&
    typeof event['type'] === 'string' &&
    EVENT_TYPES.includes(event['type']) &&
    typeof event['id'] === 'string' &&
    ID_PATTERN.test(event['id']) &&
    typeof event['sender'] === 'string' &&
    ID_PATTERN.test(event['sender']) &&
    typeof event['seq'] === 'number' &&
    Number.isSafeInteger(event['seq']) &&
    event['seq'] > 0
  );
}

/**
 * Tells the other tabs of this origin (Portal and Admin share it, and so the
 * refresh cookie) about session changes, over a `BroadcastChannel`.
 *
 * Notification only: events carry no secret, and receivers only clear their
 * state or re-check the session with the API. Malformed, duplicate and own
 * events are dropped here; stale ones are dropped by `AuthSession`. Without
 * `BroadcastChannel` nothing is sent or received and every tab keeps working
 * on its own, learning of changes on its next refresh.
 */
@Injectable({ providedIn: 'root' })
export class SessionEvents {
  private readonly channel = inject(SESSION_EVENTS_CHANNEL)(
    SESSION_EVENTS_CHANNEL_NAME,
  );
  private readonly sender = randomId();
  private readonly seen = new Set<string>();
  private readonly received = new Subject<SessionEvent>();

  /** Events from other tabs, validated and without duplicates. */
  readonly events: Observable<SessionEvent> = this.received.asObservable();
  /** Whether other tabs can be reached (`BroadcastChannel` is available). */
  readonly available = this.channel !== null;

  constructor() {
    const channel = this.channel;
    if (!channel) {
      return;
    }
    channel.onmessage = (message) => this.receive(message.data);
    inject(DestroyRef).onDestroy(() => {
      channel.onmessage = null;
      channel.close();
      this.received.complete();
    });
  }

  /** Tells the other tabs that change number `seq` (a `type`) happened. */
  publish(type: SessionEventType, seq: number): void {
    if (!this.channel) {
      return;
    }
    const event: SessionEvent = {
      v: 2,
      type,
      id: randomId(),
      sender: this.sender,
      seq,
    };
    this.remember(event.id);
    try {
      this.channel.postMessage(event);
    } catch {
      // Channel closed: the other tabs learn of the change on their next refresh.
    }
  }

  private receive(data: unknown): void {
    if (
      !isSessionEvent(data) ||
      data.sender === this.sender ||
      this.seen.has(data.id)
    ) {
      return;
    }
    this.remember(data.id);
    // A copy, so nothing but the validated fields is passed on.
    this.received.next({
      v: 2,
      type: data.type,
      id: data.id,
      sender: data.sender,
      seq: data.seq,
    });
  }

  private remember(id: string): void {
    this.seen.add(id);
    if (this.seen.size > REMEMBERED_EVENTS) {
      const [oldest] = this.seen;
      this.seen.delete(oldest);
    }
  }
}

function randomId(): string {
  const crypto = globalThis.crypto;
  if (typeof crypto?.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}
