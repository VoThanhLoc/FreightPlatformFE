/**
 * Lifetime of a JWT access token in milliseconds, from its own `iat`/`exp`
 * claims. Using the server's own interval avoids depending on the client's
 * clock agreeing with the server's. The token is NOT verified here: the API
 * verifies every token; the client only needs to know when to renew it.
 * Returns `null` when the token cannot be read.
 */
export function accessTokenLifetimeMs(token: string): number | null {
  const payload = token.split('.')[1];
  if (!payload) {
    return null;
  }
  try {
    const base64 = payload.replace(/-/g, '+').replace(/_/g, '/');
    const claims: unknown = JSON.parse(atob(base64));
    if (typeof claims !== 'object' || claims === null) {
      return null;
    }
    const { iat, exp } = claims as { iat?: unknown; exp?: unknown };
    return typeof iat === 'number' && typeof exp === 'number' && exp > iat
      ? (exp - iat) * 1000
      : null;
  } catch {
    return null;
  }
}
