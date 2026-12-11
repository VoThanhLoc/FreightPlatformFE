import { inject, Injectable } from '@angular/core';
import { SESSION_HINT_STORAGE } from './session-hint';

/** Key of the origin-wide session change counter (Portal and Admin share it). */
export const SESSION_SEQUENCE_KEY = 'fp.session-sequence';

/**
 * Numbers the changes of the browser's session (sign-in, refresh, sign-out,
 * ended session) in the order they happened, for every tab of the origin, so
 * a tab can tell a delayed old event from a newer one without any clock.
 *
 * The counter is kept in `localStorage` next to the session hint. A number is
 * allocated only while holding the origin-wide auth lock, right where the
 * hint is written, so numbers follow the order in which the cookie changed.
 * It is a plain counter: no token, id or claim. Without storage no number can
 * be allocated (`null`), and tabs then are not synchronized by events.
 */
@Injectable({ providedIn: 'root' })
export class SessionSequence {
  private readonly storage = inject(SESSION_HINT_STORAGE);

  /** The latest number allocated in this browser, or 0. */
  current(): number {
    try {
      return parseSequence(this.storage?.getItem(SESSION_SEQUENCE_KEY) ?? null);
    } catch {
      return 0;
    }
  }

  /**
   * Allocates the next number, above both the stored one and `known` (the
   * highest this tab has seen, in case storage was cleared). Call only while
   * holding the auth lock.
   */
  next(known: number): number | null {
    if (!this.storage) {
      return null;
    }
    const next = Math.max(this.current(), known) + 1;
    if (!Number.isSafeInteger(next)) {
      return null;
    }
    try {
      this.storage.setItem(SESSION_SEQUENCE_KEY, String(next));
      return next;
    } catch {
      return null; // Storage full or disabled.
    }
  }
}

/** A stored or received sequence number: a positive safe integer, otherwise 0. */
export function parseSequence(value: string | null): number {
  if (value === null || !/^[1-9][0-9]{0,15}$/.test(value)) {
    return 0;
  }
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) ? parsed : 0;
}
