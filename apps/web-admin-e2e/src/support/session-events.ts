import type { BrowserContext, Page } from '@playwright/test';

/** The channel the web clients use (`SESSION_EVENTS_CHANNEL_NAME`). */
export const SESSION_CHANNEL = 'freight-platform.session';
/** The origin-wide auth lock (`AUTH_LOCK_NAME`). */
export const AUTH_LOCK = 'freight-platform.auth';
/** The origin-wide change counter (`SESSION_SEQUENCE_KEY`). */
export const SEQUENCE_KEY = 'fp.session-sequence';

/**
 * Records every session event posted in the browser context: each page gets
 * its own listening `BroadcastChannel`, which receives the messages of the
 * application's channels in every tab, its own included.
 */
export async function recordSessionEvents(
  context: BrowserContext,
): Promise<void> {
  await context.addInitScript((name) => {
    const seen: unknown[] = [];
    (window as unknown as { __sessionEvents: unknown[] }).__sessionEvents =
      seen;
    if (typeof BroadcastChannel === 'function') {
      new BroadcastChannel(name).onmessage = (event) => seen.push(event.data);
    }
  }, SESSION_CHANNEL);
}

/** The session events a page has seen so far. */
export function sessionEvents(page: Page): Promise<Record<string, unknown>[]> {
  return page.evaluate(
    () =>
      (window as unknown as { __sessionEvents: Record<string, unknown>[] })
        .__sessionEvents,
  );
}

/** Posts `message` on the session channel from `page`, as a script of the origin could. */
export function postSessionMessage(
  page: Page,
  message: unknown,
): Promise<void> {
  return page.evaluate(
    ([name, data]) => {
      const channel = new BroadcastChannel(name as string);
      channel.postMessage(data);
      channel.close();
    },
    [SESSION_CHANNEL, message] as const,
  );
}

/**
 * A well-formed event of `type` as another tab makes it: its change is
 * numbered in the origin-wide order under the auth lock, as a sign-in would
 * be. Post it with `postSessionMessage`, now or later (a delayed event).
 */
export async function anotherTabsEvent(
  page: Page,
  type: string,
): Promise<Record<string, unknown>> {
  const seq = await page.evaluate(
    ([lock, key]) =>
      navigator.locks.request(lock, async () => {
        const next = Number(localStorage.getItem(key) ?? '0') + 1;
        localStorage.setItem(key, String(next));
        return next;
      }),
    [AUTH_LOCK, SEQUENCE_KEY] as const,
  );
  return {
    v: 2,
    type,
    id: `e2e-${type.toLowerCase()}-${seq}`,
    sender: 'e2e-other-tab',
    seq,
  };
}

/** The latest number of the origin-wide order. */
export async function currentSequence(page: Page): Promise<number> {
  return Number(
    (await page.evaluate((key) => localStorage.getItem(key), SEQUENCE_KEY)) ??
      '0',
  );
}

/**
 * Waits until `page` has finished the auth work it started: lets pending
 * events be handled, then waits for the origin-wide auth lock, which every
 * login, refresh-token and logout request holds while it runs.
 */
export async function authSettled(page: Page): Promise<void> {
  await page.evaluate(async (lock) => {
    await new Promise((resolve) => setTimeout(resolve));
    await navigator.locks.request(lock, () => undefined);
  }, AUTH_LOCK);
}

/** Makes the browser context behave like a browser without `BroadcastChannel`. */
export async function removeBroadcastChannel(
  context: BrowserContext,
): Promise<void> {
  await context.addInitScript(() => {
    delete (window as unknown as { BroadcastChannel?: unknown })
      .BroadcastChannel;
  });
}

/**
 * Lets tests hide and show pages. Playwright has no API to change a page's
 * visibility (headless Chromium reports every page as visible), so the
 * Page Visibility API is emulated: `document.visibilityState` and
 * `document.hidden` follow `setHidden`, which fires `visibilitychange` as the
 * browser does when a tab is hidden or shown.
 */
export async function emulateVisibility(
  context: BrowserContext,
): Promise<void> {
  await context.addInitScript(() => {
    let hidden = false;
    Object.defineProperty(Document.prototype, 'visibilityState', {
      configurable: true,
      get: () => (hidden ? 'hidden' : 'visible'),
    });
    Object.defineProperty(Document.prototype, 'hidden', {
      configurable: true,
      get: () => hidden,
    });
    (
      window as unknown as { __setHidden: (value: boolean) => void }
    ).__setHidden = (value) => {
      hidden = value;
      document.dispatchEvent(new Event('visibilitychange'));
    };
  });
}

/** Hides or shows `page` (requires `emulateVisibility`). */
export function setHidden(page: Page, hidden: boolean): Promise<void> {
  return page.evaluate(
    (value) =>
      (
        window as unknown as { __setHidden: (value: boolean) => void }
      ).__setHidden(value),
    hidden,
  );
}
