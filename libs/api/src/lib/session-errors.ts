/**
 * The signed-in identity changed (sign-out, sign-in or another account took
 * over the shared browser session) while the request was in progress. The
 * request was not sent, not retried, or its response was discarded: it was
 * started for the previous user and must never complete for the new one.
 */
export class SessionChangedError extends Error {
  override readonly name = 'SessionChangedError';

  constructor() {
    super('The signed-in session changed while the request was in progress.');
  }
}

/**
 * The access token could not be renewed for now (server unreachable, rate
 * limited or misconfigured) and the client is waiting before it tries again.
 * The session itself is kept.
 */
export class SessionUnavailableError extends Error {
  override readonly name = 'SessionUnavailableError';

  constructor() {
    super('The session cannot be renewed right now. Try again shortly.');
  }
}
