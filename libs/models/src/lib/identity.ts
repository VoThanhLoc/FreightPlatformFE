// Identity contracts of the FreightPlatform Web API (`/api/auth`), browser mode.
// Source of truth: FreightPlatformBE Identity.Application (AuthDtos.cs, UserDto.cs),
// Freight.Api/Controllers/Auth (AuthRequests.cs, BrowserAuthResponse.cs),
// Freight.Api/Authentication/BrowserSession and Identity.Domain/Roles.

/** Account state (`UserStatus` enum serialized with `ToString()`). */
export type UserStatus = 'Active' | 'Suspended';

/** `UserDto`: safe projection of an account. `roles`/`permissions` are global (platform-wide). */
export interface UserAccount {
  readonly id: string;
  readonly email: string | null;
  readonly emailVerified: boolean;
  readonly phoneNumber: string | null;
  readonly phoneVerified: boolean;
  readonly status: UserStatus;
  readonly fullName: string;
  readonly avatarUrl: string | null;
  readonly createdAt: string;
  readonly lastLoginAt: string | null;
  readonly roles: readonly string[];
  readonly permissions: readonly string[];
}

/**
 * `BrowserAuthResponse`: returned by `POST /api/auth/login` and
 * `POST /api/auth/refresh-token` in browser mode (`X-FP-Client: browser`).
 * It has no refresh token: that travels only in the HttpOnly refresh cookie,
 * which the browser application can neither read nor send by hand.
 */
export interface AuthTokens {
  readonly tokenType: 'Bearer';
  readonly accessToken: string;
  readonly accessTokenExpiresAt: string;
  /** When the refresh cookie lapses (not secret). */
  readonly refreshTokenExpiresAt: string;
  readonly sessionId: string;
  readonly user: UserAccount;
}

/** `LoginRequest`: `identifier` is an e-mail address or an E.164 phone number. */
export interface LoginRequest {
  readonly identifier: string;
  readonly password: string;
  readonly deviceName?: string;
  readonly deviceId?: string;
}

/** Global roles (`Identity.Domain.Roles.SystemRoles`). */
export const PlatformRoles = {
  PlatformAdmin: 'PLATFORM_ADMIN',
} as const;

/** Global permissions (`Identity.Domain.Roles.IdentityPermissions`). */
export const IdentityPermissions = {
  UserRead: 'IDENTITY.USER.READ',
} as const;

/** Stable `errorCode` values of `/api/identity/users` (`IdentityErrors`). */
export const IdentityErrorCodes = {
  /** 404: no account has this id. */
  UserNotFound: 'User.NotFound',
} as const;

/** Stable `errorCode` values of the auth endpoints (`IdentityErrors`, `BrowserSessionErrors`). */
export const AuthErrorCodes = {
  InvalidCredentials: 'Auth.InvalidCredentials',
  AccountSuspended: 'Auth.AccountSuspended',
  InvalidRefreshToken: 'Auth.InvalidRefreshToken',
  RefreshTokenAlreadyRotated: 'Auth.RefreshTokenAlreadyRotated',
  /** 400: the `X-FP-Client` header is not exactly `browser`. */
  ClientModeInvalid: 'Auth.ClientModeInvalid',
  /** 403: `Origin` not allowed, or `Sec-Fetch-Site` is not `same-origin`. */
  BrowserOriginNotAllowed: 'Auth.BrowserOriginNotAllowed',
  /** 415: browser-mode request without `Content-Type: application/json`. */
  BrowserContentTypeInvalid: 'Auth.BrowserContentTypeInvalid',
  /** 400: a browser-mode request sent a refresh token in its body. */
  RefreshTokenNotAllowedInBody: 'Auth.RefreshTokenNotAllowedInBody',
} as const;
