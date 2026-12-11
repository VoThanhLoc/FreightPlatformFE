import { aJwt } from '@freight-platform/models/testing';
import { accessTokenLifetimeMs } from './access-token-lifetime';

describe('accessTokenLifetimeMs', () => {
  it('reads the lifetime from the iat and exp claims', () => {
    expect(accessTokenLifetimeMs(aJwt({ iat: 1000, exp: 1900 }))).toBe(900_000);
  });

  it.each(['', 'not-a-jwt', 'a.%%%.c', aJwt({ iat: 1000, exp: 1000 })])(
    'returns null for an unreadable token (%s)',
    (token) => {
      expect(accessTokenLifetimeMs(token)).toBeNull();
    },
  );
});
