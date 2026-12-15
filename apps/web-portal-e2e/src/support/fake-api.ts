import type { Page, Route } from '@playwright/test';
import { randomBytes } from 'node:crypto';
import {
  InvitationStatuses,
  OrganizationMemberStatuses,
  OrganizationRoles,
  OrganizationTypes,
  type CreatedInvitation,
  type Organization,
  type OrganizationInvitation,
  type OrganizationMember,
  type UserAccount,
  type Vehicle,
  type VehicleAgreement,
  type VehicleMasterData,
  type VehicleOwnership,
  type VehicleSummary,
} from '@freight-platform/models';
import {
  aMembership,
  aPage,
  aVehicle,
  someTokens,
  theDefaultOrganizationRoles,
} from '@freight-platform/models/testing';

/** The Development cookie of FreightPlatformBE (`appsettings.Development.json`). */
export const REFRESH_COOKIE = 'FreightPlatform.Refresh';

/**
 * `OrganizationRolePolicy.Ranks`, written here on its own (not taken from the
 * roles the app reads), so the fake's rank checks cannot agree with the app's
 * by construction. Unknown codes rank 0.
 */
const RANKS: Readonly<Record<string, number>> = {
  OWNER: 100,
  ADMIN: 80,
  MANAGER: 60,
  DISPATCHER: 40,
  ACCOUNTANT: 40,
  DRIVER: 20,
  MEMBER: 20,
};
const rankOf = (roles: readonly string[]) =>
  Math.max(0, ...roles.map((role) => RANKS[role] ?? 0));
/** `Organization.RoleCodesOf`: highest rank first, then by code. */
const byRank = (roles: readonly string[]) =>
  [...roles].sort(
    (a, b) => (RANKS[b] ?? 0) - (RANKS[a] ?? 0) || (a < b ? -1 : a > b ? 1 : 0),
  );

/**
 * `ContactIdentifiers.NormalizeEmail`, written here on its own: trimmed, at
 * most 254 characters, no whitespace, one `@`, a host with an inner dot;
 * lower-cased. `null` when refused.
 */
const fakeEmail = (input: string): string | null => {
  const value = input.trim();
  const at = value.lastIndexOf('@');
  const host = value.slice(at + 1);
  return value.length <= 254 &&
    !/\s/.test(value) &&
    at > 0 &&
    !value.slice(0, at).includes('@') &&
    /^[^.].*\.[^.]+$/.test(host) &&
    !host.endsWith('.')
    ? value.toLowerCase()
    : null;
};
/**
 * `ContactIdentifiers.NormalizePhoneNumber`, written here on its own: raw
 * input over 32 characters is refused; spaces, dashes, dots and parentheses
 * go; a leading 00 becomes +; then E.164 (+, 8 to 15 digits, no leading 0).
 */
const fakePhone = (input: string): string | null => {
  if (!input.trim() || input.length > 32) {
    return null;
  }
  const compact = input.replace(/[ \-.()]/g, '').replace(/^00/, '+');
  return /^\+[1-9]\d{7,14}$/.test(compact) ? compact : null;
};
/** `OrganizationInvitation.StatusAt`: an overdue PENDING one is EXPIRED. */
const statusAt = (invitation: OrganizationInvitation, now: number) =>
  invitation.status === 'PENDING' && Date.parse(invitation.expiresAt) <= now
    ? 'EXPIRED'
    : invitation.status;
/** `InvitationStatusErrors.For`. */
const NOT_PENDING: Readonly<Record<string, string>> = {
  EXPIRED: 'Invitation.Expired',
  ACCEPTED: 'Invitation.AlreadyAccepted',
  REJECTED: 'Invitation.AlreadyRejected',
  REVOKED: 'Invitation.Revoked',
};

/** The API's `:guid` route constraint. */
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/**
 * What `[FromQuery] int?` model binding makes of a query value: absent or
 * blank is null; anything that is not an Int32 fails binding, which
 * `[ApiController]` answers with a 400 before the action runs.
 */
function boundInt(value: string | null): number | null | 'invalid' {
  const text = value?.trim() ?? '';
  if (!text) {
    return null;
  }
  const n = Number(text);
  return /^[+-]?\d+$/.test(text) && n >= -2147483648 && n <= 2147483647
    ? n
    : 'invalid';
}
/** A model validation failure (`[ApiController]`): 400 without an errorCode. */
const modelInvalid = (route: Route) =>
  route.fulfill({
    status: 400,
    contentType: 'application/problem+json',
    json: { status: 400, errors: { request: ['Invalid.'] }, traceId: 'e2e' },
  });
/**
 * `VehicleAccess.EffectivePermissions` of FreightPlatformBE, written here on
 * its own (in `VehiclePermissions.All` order): an active managing party with
 * OWNER or ADMIN rights holds every code; an operating party the read codes.
 */
const FAKE_MANAGE_ALL = [
  'VEHICLES.VEHICLE.READ',
  'VEHICLES.VEHICLE.MANAGE',
  'VEHICLES.DOCUMENT.READ',
  'VEHICLES.OWNERSHIP.MANAGE',
  'VEHICLES.AGREEMENT.READ',
  'VEHICLES.AGREEMENT.MANAGE',
];
const FAKE_READ_ONLY = [
  'VEHICLES.VEHICLE.READ',
  'VEHICLES.DOCUMENT.READ',
  'VEHICLES.AGREEMENT.READ',
];
/** A model validation failure listing the properties, keyed like ASP.NET. */
const modelErrors = (route: Route, keys: readonly string[]) =>
  route.fulfill({
    status: 400,
    contentType: 'application/problem+json',
    json: {
      status: 400,
      title: 'One or more validation errors occurred.',
      errors: Object.fromEntries(keys.map((key) => [key, ['Invalid.']])),
      traceId: 'e2e',
    },
  });
const pascal = (key: string) => key.charAt(0).toUpperCase() + key.slice(1);
/** A `DateOnly` System.Text.Json reads: a real `yyyy-MM-dd` date. */
const isIsoDate = (value: string) => {
  const date = new Date(`${value}T00:00:00Z`);
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    !Number.isNaN(date.getTime()) &&
    date.toISOString().startsWith(value)
  );
};
/** Vehicle properties that are not part of its specification. */
type NonSpecificationKey =
  | 'id'
  | 'vehicleCode'
  | 'licensePlate'
  | 'status'
  | 'ownershipStatus'
  | 'relation'
  | 'permissions'
  | 'createdAt'
  | 'updatedAt';
/**
 * Model binding and `[Required]` / `[StringLength]` of
 * `VehicleSpecificationRequest` (shared by register and update): every
 * failing property is added to `invalid`, keyed like ASP.NET.
 */
function bindSpecification(
  spec: Record<string, unknown> | null,
  invalid: string[],
): void {
  if (!spec) {
    invalid.push('Specification');
    return;
  }
  const str = (key: string, max: number, required: boolean) => {
    const name = `Specification.${pascal(key)}`;
    const value = spec[key];
    if (!bindsToString(value)) {
      invalid.push(`$.specification.${key}`);
    } else if (
      required &&
      (value === undefined || value === null || value === '')
    ) {
      invalid.push(name);
    } else if (typeof value === 'string' && value.length > max) {
      invalid.push(name);
    }
  };
  const num = (key: string, required: boolean, integer = false) => {
    const value = spec[key];
    if (value === undefined || value === null) {
      if (required) invalid.push(`Specification.${pascal(key)}`);
    } else if (
      typeof value !== 'number' ||
      (integer && !Number.isInteger(value))
    ) {
      invalid.push(`$.specification.${key}`);
    }
  };
  str('vehicleType', 40, true);
  for (const [key, max] of [
    ['bodyType', 40],
    ['manufacturer', 100],
    ['model', 100],
    ['color', 50],
    ['trailerType', 40],
    ['transmissionType', 40],
    ['specialVehicleType', 40],
  ] as const) {
    str(key, max, false);
  }
  num('manufactureYear', false, true);
  for (const key of [
    'designGrossWeight',
    'payloadCapacity',
    'length',
    'width',
    'height',
  ]) {
    num(key, true);
  }
  num('volume', false);
  num('trailerGrossWeight', false);
  if (
    spec['hasTrailer'] !== undefined &&
    typeof spec['hasTrailer'] !== 'boolean'
  ) {
    invalid.push('$.specification.hasTrailer');
  }
}
/**
 * `MasterDataSeed` of FreightPlatformBE (types and bodies in sort order, the
 * names as seeded), written here on its own.
 */
export const SEEDED_VEHICLE_MASTER_DATA: VehicleMasterData = (() => {
  const all = [
    'CONTAINER',
    'FLATBED',
    'BOX',
    'REFRIGERATED',
    'TANKER',
    'DUMP',
    'CURTAIN_SIDE',
    'OTHER',
  ];
  const sorted = (codes: string[]) => [...codes].sort();
  const type = (
    code: string,
    name: string,
    requiresBodyType: boolean,
    supportsTrailer: boolean,
    compatible: string[],
  ) => ({
    code,
    name,
    isActive: true,
    requiresBodyType,
    supportsTrailer,
    compatibleBodyTypes: sorted(compatible),
  });
  return {
    vehicleTypes: [
      type(
        'TRUCK',
        'Truck',
        true,
        true,
        all.filter((b) => b !== 'CONTAINER'),
      ),
      type('TRACTOR', 'Tractor unit', false, true, []),
      type('TRAILER', 'Trailer', true, false, all),
      type('VAN', 'Van', true, false, ['BOX', 'REFRIGERATED', 'OTHER']),
      type('PICKUP', 'Pickup', true, false, ['FLATBED', 'BOX', 'OTHER']),
      type('OTHER', 'Other', false, true, all),
    ],
    bodyTypes: [
      ['CONTAINER', 'Container carrier'],
      ['FLATBED', 'Flatbed'],
      ['BOX', 'Box'],
      ['REFRIGERATED', 'Refrigerated'],
      ['TANKER', 'Tanker'],
      ['DUMP', 'Dump'],
      ['CURTAIN_SIDE', 'Curtain side'],
      ['OTHER', 'Other'],
    ].map(([code, name]) => ({ code, name, isActive: true })),
  };
})();

/** `EnumCode.TryParse<VehicleStatus>`: trimmed, any case. */
const VEHICLE_STATUS_CODES = ['ACTIVE', 'INACTIVE', 'DECOMMISSIONED'];
/** `MasterDataCode.Normalize`: trimmed, upper-cased, 2–40 of A-Z, 0-9, _. */
const fakeMasterCode = (input: string) => {
  const value = input.trim().toUpperCase();
  return /^[A-Z0-9_]{2,40}$/.test(value) ? value : null;
};
/** `NormalizePlateSearch`: separators dropped, 1–12 ASCII letters or digits. */
const fakePlateSearch = (input: string) => {
  const value = input
    .trim()
    .toUpperCase()
    .replace(/[ ._-]/g, '');
  return /^[A-Z0-9]{1,12}$/.test(value) ? value : null;
};

/** A JSON value System.Text.Json binds to `string?` (absent, null or a string). */
const bindsToString = (value: unknown) =>
  value === undefined || value === null || typeof value === 'string';

/**
 * Network-level stand-in for the FreightPlatform Web API in **browser mode**,
 * answering the `/api/auth` and `/api/organizations` endpoints the web clients
 * use with bodies shaped like the real DTOs. Like the API it:
 * - refuses auth requests without `X-FP-Client: browser`, without a JSON body,
 *   or with a refresh token in the body;
 * - keeps the refresh token only in an HttpOnly cookie (`Path=/api/auth`) in
 *   the browser context's cookie jar, shared by every tab, and rotates it on
 *   each refresh; responses never contain it;
 * - signs in the account of the login `identifier` (the constructor's `user`
 *   unless `accounts` names another), replacing the browser's session;
 * - answers `GET /api/organizations` for the user the access token was
 *   issued to (`organizationsByUser`, else `organizations`), applying the
 *   `type` filter and `page`/`pageSize` paging like the API;
 * - answers `GET /api/organizations/{id}` with the organization and the
 *   caller's membership, or 404 `Organization.NotFound` for a non-member;
 * - creates organizations (`POST /api/organizations`) with the API's code,
 *   name and type checks and its unique code (409
 *   `Organization.CodeAlreadyExists`); the creator becomes OWNER and the new
 *   organization is listed for them afterwards.
 * - updates a profile (`PUT /api/organizations/{id}`) with the API's order of
 *   checks: 401 without a known token, 404 for a non-member, 403 without
 *   ORGANIZATION.UPDATE, 422 `Organization.NotActive`, then the first invalid
 *   field (type, name, tax code, e-mail, phone; name, tax code and phone
 *   are normalized as the API does, the e-mail check is simpler). Only a request that passes them all meets an `updateFailures`
 *   entry. A successful update replaces all five fields, and the updated
 *   organization is what every member who can access it then reads.
 * - lists members (`GET /api/organizations/{id}/members`) like
 *   ListMembersHandler: 401, 404 for a non-member, 403 without MEMBER.READ,
 *   400 for an unknown status (`OrganizationMember.StatusInvalid`) or role
 *   (`OrganizationRole.Unknown`) or bad paging (`Paging.Invalid`); then
 *   current members (not REMOVED) unless a status is given, the role filter,
 *   joined date then id order, and the page. Members come from
 *   `membersByOrganization`.
 * - reads one member (`GET /api/organizations/{id}/members/{memberId}`) like
 *   GetMemberHandler: 401, 404 `Organization.NotFound` for a non-member, 403
 *   for someone else's membership without MEMBER.READ (one's own is always
 *   readable), then 404 `OrganizationMember.NotFound` for a member id not in
 *   this organization; an organization or member id that is not a GUID gets
 *   a bare 404 (the route's `:guid` constraints).
 * - lists the roles (`GET /api/organizations/{id}/roles`) like
 *   ListOrganizationRolesHandler: 401, 404 for a non-member, then the default
 *   roles, highest rank first.
 * - suspends, reactivates and removes members (`POST …/members/{id}/suspend`,
 *   `POST …/reactivate`, `DELETE …/members/{id}`) like
 *   ChangeMemberStatusHandler: 401, 404 `Organization.NotFound` for a
 *   non-member, 403 without MEMBER.MANAGE, 422 `Organization.NotActive`, 404
 *   `OrganizationMember.NotFound` (also for a REMOVED member: `FindMember`
 *   skips them), 422 `OrganizationMember.CannotManageSelf`,
 *   403 `OrganizationMember.NotManageable` unless the caller's highest rank is
 *   strictly above the member's, then the member's status (422
 *   `OrganizationMember.NotActive`, `.NotSuspended`).
 *   Only a request that passes them all meets a `memberStatusFailures` entry.
 *   A change sets the status and its timestamps as the domain does, and is
 *   what the members list and detail then return.
 * - assigns and removes roles (`PUT` / `DELETE …/members/{id}/roles/{code}`)
 *   like MemberRolesHandler: 401, 404 `Organization.NotFound` for a
 *   non-member, 403 without ROLE.ASSIGN, 422 `Organization.NotActive`, 400
 *   `OrganizationRole.Unknown` (the code trimmed and upper-cased), 404
 *   `OrganizationMember.NotFound` (REMOVED members too), 422
 *   `OrganizationMember.CannotManageSelf`, 403
 *   `OrganizationMember.NotManageable` unless the caller outranks the member,
 *   403 `OrganizationRole.NotGrantable` for OWNER or a role not ranked below
 *   the caller; then the domain: assigning a held role or removing an absent
 *   one answers 200 with the member unchanged (no `updatedAt` change), and
 *   removing the last role 422 `OrganizationMember.RoleRequired`. Suspended
 *   members' roles may change. Only a request that passes them all meets a
 *   `roleChangeFailures` entry. Roles come back highest rank first.
 * - lists, creates and revokes invitations (`…/invitations`) like
 *   OrganizationInvitationsController and its handlers:
 *   - list: 401, a model-binding 400 without a code for a `page` or
 *     `pageSize` that is not an Int32 (before the handler), 404
 *     `Organization.NotFound`, 403 without INVITATION.READ
 *     (any organization status), 400 `Invitation.StatusInvalid` (trimmed,
 *     any case), 400 `Paging.Invalid`; newest first (created, then id),
 *     with the status as of now (an overdue PENDING one is EXPIRED, also for
 *     the filter). Never a token.
 *   - create: 401; then `[ApiController]` model validation, before the
 *     handler and so before its 404/403/422: a 400 without a code for a
 *     missing or non-object body, an e-mail or phone that is not a string,
 *     roles that are not a list of strings, or the model limits (e-mail over
 *     254, phone over 32 characters, more than 7 roles); then the handler:
 *     404, 403 without
 *     INVITATION.MANAGE, 422 `Organization.NotActive`, 400
 *     `Invitation.RecipientRequired` unless exactly one of e-mail and phone,
 *     `.RecipientEmailInvalid`, `.RecipientPhoneInvalid` (normalized as
 *     `ContactIdentifiers` does), then each distinct role (default MEMBER;
 *     trimmed, upper-cased): 400 `OrganizationRole.Unknown`, 403
 *     `OrganizationRole.NotGrantable` (OWNER, or not ranked below the
 *     caller); 409 `Invitation.AlreadyPending` while a pending, unexpired
 *     invitation exists for that recipient. Then 201 with the invitation
 *     (expiring in 7 days), a fresh 43-character token and delivery
 *     `NOT_SENT`; only the invitation is kept, never the token.
 *   - revoke: 401, 404, 403 without INVITATION.MANAGE, 422
 *     `Organization.NotActive`, 404 `Invitation.NotFound`, 422 unless it
 *     is still pending as of now (`Invitation.Expired`, `.AlreadyAccepted`,
 *     `.AlreadyRejected`, `.Revoked`), 403 `OrganizationRole.NotGrantable`
 *     unless the caller could grant every role on it that still exists
 *     (roles the organization no longer has are left out, as the handler's
 *     `OfType<string>()` does). No body is read, so no model validation.
 *   Only requests that pass every check meet an `invitationCreateFailures`
 *   or `invitationRevokeFailures` entry.
 *
 * - answers `GET /api/vehicle-types` (any signed-in user; 401 otherwise)
 *   with `vehicleMasterData`, by default the backend's seed
 *   (`SEEDED_VEHICLE_MASTER_DATA`, its English names included).
 * - lists vehicles (`GET /api/vehicles`) like VehicleQueriesHandler.ListAsync:
 *   401; a model-binding 400 without a code for a `page` or `pageSize`
 *   that is not an Int32; then 400 `Paging.Invalid` (page 1–100000, size
 *   1–100, defaults 1 and 20), `Vehicle.StatusInvalid` (trimmed, any
 *   case; blank means no filter), `Vehicle.VehicleTypeUnknown` and
 *   `.BodyTypeUnknown` (normalized, looked up in `vehicleMasterData`,
 *   inactive ones included), `Vehicle.LicensePlateInvalid` for a
 *   `licensePlate` that is present but normalizes to nothing valid (an
 *   empty one too); only a request that passes them all meets a
 *   `vehicleListFailures` entry. Then the caller's vehicles from
 *   `vehiclesByUser` (the API derives them from ownerships and
 *   agreements; the fake is told), filtered (plate prefix), ordered by plate
 *   then id, one page.
 *
 * - reads one vehicle (`GET /api/vehicles/{id}`) like
 *   VehicleQueriesHandler.GetAsync: a bare 404 for an id that is not a GUID
 *   (the route constraint, before authentication), 401, 403
 *   `Vehicle.Forbidden` for a vehicle in `unreadableVehicles`, 404
 *   `Vehicle.NotFound` for one the caller has no relation to (not in their
 *   `vehiclesByUser`); only then a `vehicleDetailFailures` entry; the
 *   vehicle from `vehicleDetails` (else built from the summary) with the
 *   caller's relation and permissions (`vehiclePermissions`, else every
 *   code for MANAGER and the read codes for OPERATOR).
 *
 * - registers a vehicle (`POST /api/vehicles`) like RegisterVehicleHandler:
 *   401; model binding and `[Required]` / `[StringLength]` of
 *   RegisterVehicleRequest (400 without a code, `errors` keyed like
 *   ASP.NET: `LicensePlate`, `Specification.Length`); then 400
 *   `Vehicle.LicensePlateInvalid` (LicensePlateFormat), `Party.TypeInvalid`,
 *   403 `Vehicle.OwnerOrganizationNotAllowed` unless the owner is the
 *   caller or an ACTIVE organization of theirs where they are OWNER or ADMIN
 *   (VehicleRolePolicy), 400 `Vehicle.CodeInvalid`, `.VehicleTypeUnknown`,
 *   `.BodyTypeUnknown`, the classification codes (inactive type, body
 *   required / not allowed / incompatible / inactive, trailer not
 *   supported), the specification codes in VehicleSpecification order, 409
 *   `Vehicle.LicensePlateInUse` (every vehicle known to the fake and
 *   `takenPlates`), and last 422 `Ownership.StartInFuture` (after today in
 *   UTC). Only then a `vehicleRegisterFailures` entry. The vehicle is
 *   answered 201 with PENDING_VERIFICATION ownership and every permission
 *   code, and becomes the
 *   registering user's (relation MANAGER) for the list and detail reads.
 *
 * - updates a vehicle (`PUT /api/vehicles/{id}`) like
 *   VehicleCommandsHandler.UpdateAsync: a bare 404 for an id that is not a
 *   GUID, 401, model binding of UpdateVehicleRequest (400 `Specification`
 *   or its properties), 404 `Vehicle.NotFound` without a relation, 403
 *   `Vehicle.Forbidden` without VEHICLES.VEHICLE.MANAGE in the caller's
 *   permissions (as `GET` lists them), 422 `Vehicle.PartyNotActive` for a
 *   vehicle in `inactiveManagerVehicles`; then the same specification
 *   checks as registration, except that the vehicle's own inactive type or
 *   body is accepted; 422 `Vehicle.Decommissioned`; only then a
 *   `vehicleUpdateFailures` entry. The specification is replaced and
 *   answered 200 with the caller's permissions; list and detail reads show
 *   it to every user related to the vehicle.
 *
 * - changes a vehicle's status (`POST /api/vehicles/{id}/status`) like
 *   VehicleCommandsHandler.ChangeStatusAsync: a bare 404 for an id that is
 *   not a GUID, 401, model binding of ChangeVehicleStatusRequest (400
 *   `Status`: missing, blank or over 40 characters; `$.status` when not a
 *   string), 400 `Vehicle.StatusInvalid` (not ACTIVE, INACTIVE or
 *   DECOMMISSIONED, trimmed, any case; before the vehicle is loaded), 404
 *   `Vehicle.NotFound` without a relation, 403 `Vehicle.Forbidden` without
 *   VEHICLES.OWNERSHIP.MANAGE for DECOMMISSIONED or VEHICLES.VEHICLE.MANAGE
 *   otherwise, 422 `Vehicle.PartyNotActive` (`inactiveManagerVehicles`),
 *   422 `Vehicle.Decommissioned` (final), 422 `Vehicle.StatusUnchanged`;
 *   only then a `vehicleStatusFailures` entry (409
 *   `Vehicle.ConcurrentModification` is the API's save conflict). The status
 *   is changed for list and detail reads of every related user, and answered
 *   200 with the caller's permissions (decommissioning keeps them, as the
 *   API does). Decommissioning cancels a pending ownership claim (the
 *   vehicle's ownership status then reads NOT_VERIFIED), as the domain does.
 * - reads a vehicle's ownership history (`GET /api/vehicles/{id}/ownerships`)
 *   like OwnershipHandler.ListHistoryAsync: a bare 404 for an id that is not
 *   a GUID, 401, 400 `Paging.Invalid` (page 1–100000, size 1–100, defaults
 *   1 and 20; before the vehicle is loaded), 404 `Vehicle.NotFound` without
 *   a relation, 403 `Vehicle.Forbidden` unless the caller is the managing
 *   party with VEHICLES.VEHICLE.READ (an operator always gets 403); only then
 *   an `ownershipHistoryFailures` entry. Newest first (start date, then
 *   created). Each request's query string is kept in
 *   `ownershipHistoryQueries`.
 * - reads the current ownership (`GET /api/vehicles/{id}/ownerships/current`)
 *   like OwnershipHandler.GetCurrentAsync: a bare 404 for an id that is not a
 *   GUID, 401, 404 `Vehicle.NotFound` without a relation, 403
 *   `Vehicle.Forbidden` without VEHICLES.VEHICLE.READ (manager or operator);
 *   only then an `ownershipCurrentFailures` entry; the VERIFIED record, else
 *   404 `Ownership.NoVerifiedOwner`.
 *   The records come from `vehicleOwnerships` (by vehicle id). A vehicle
 *   without an entry gets one record made from its ownership status (VERIFIED,
 *   PENDING_VERIFICATION, or CANCELLED for NOT_VERIFIED): a registration claim
 *   owned by the user who manages it. Registration adds a pending claim of the
 *   chosen owner. Owners are ids only: the API returns no names.
 * - files an ownership claim (`POST /api/vehicles/{id}/ownerships`) like
 *   OwnershipHandler.ClaimAsync and Vehicle.ClaimOwnership: a bare 404 for an
 *   id that is not a GUID, 401, model binding of ClaimOwnershipRequest (400
 *   `OwnershipStartDate` when missing or null, `$.ownershipStartDate` when
 *   not a real `yyyy-MM-dd` date, `$.supportingDocumentId` when not a GUID),
 *   404 `Vehicle.NotFound` without a relation, 403 `Vehicle.Forbidden`
 *   unless the caller is the managing party with VEHICLES.OWNERSHIP.MANAGE,
 *   422 `Vehicle.PartyNotActive` (`inactiveManagerVehicles`), 400
 *   `Document.NotUsable` for any document (the fake keeps none), then 422
 *   `Vehicle.Decommissioned`, `Ownership.AlreadyVerified`,
 *   `Ownership.ClaimPending`, `Ownership.StartInFuture` (after today in UTC;
 *   no lower bound), in the domain's order; only then an
 *   `ownershipClaimFailures` entry. A REGISTRATION claim of the managing
 *   party (the newest record's owner, else the caller) is added
 *   PENDING_VERIFICATION, the vehicle's ownership status reads
 *   PENDING_VERIFICATION, and it is answered 201. Bodies are kept in
 *   `ownershipClaimBodies`.
 * - withdraws a pending ownership record
 *   (`POST /api/vehicles/{id}/ownerships/{ownershipId}/withdraw`, no body)
 *   like OwnershipHandler.WithdrawAsync and Vehicle.WithdrawOwnershipClaim: a
 *   bare 404 for ids that are not GUIDs, 401, 404 `Vehicle.NotFound` without
 *   a relation, 403 `Vehicle.Forbidden` unless the caller is the managing
 *   party with VEHICLES.OWNERSHIP.MANAGE (any such user, not only the one who
 *   filed it), 422 `Vehicle.PartyNotActive`, 404 `Ownership.NotFound` (no such
 *   record on the vehicle), 422 `Vehicle.Decommissioned`, 422
 *   `Ownership.NotPending`, in that order; only then an
 *   `ownershipWithdrawFailures` entry. The record (REGISTRATION or TRANSFER)
 *   becomes CANCELLED and stays in the history, the vehicle's ownership status
 *   is computed again (VERIFIED, else NOT_VERIFIED), and the record is
 *   answered 200. Paths are kept in `ownershipWithdrawRequests`.
 * - requests an ownership transfer (`POST /api/vehicles/{id}/ownerships/transfers`)
 *   like OwnershipHandler.TransferAsync and Vehicle.RequestOwnershipTransfer:
 *   a bare 404 for an id that is not a GUID, 401, model binding of
 *   TransferOwnershipRequest (400 `NewOwnerType` / `TransferDate` when missing,
 *   `$.newOwnerUserId`, `$.newOwnerOrganizationId`, `$.supportingDocumentId`
 *   when not GUIDs, `$.transferDate` when not a real date), 400
 *   `Party.TypeInvalid` (not USER / ORGANIZATION with exactly its non-empty
 *   id) before the vehicle is read, 404 `Vehicle.NotFound`, 403
 *   `Vehicle.Forbidden`, 422 `Vehicle.PartyNotActive`, 400 `Party.NotFound`
 *   (a user other than the signed-in one, `accounts` and
 *   `activeTransferUsers`; an organization other than the ACTIVE ones given
 *   and `activeTransferOrganizations`), 400 `Document.NotUsable` for any
 *   document, then 422 `Vehicle.Decommissioned`, `Ownership.NotVerified`,
 *   `Ownership.ClaimPending`, `Ownership.TransferToSameOwner`,
 *   `Ownership.PeriodsOverlap` (on or before the verified ownership's start
 *   date), `Ownership.StartInFuture` (after today in UTC), in the domain's
 *   order; only then an `ownershipTransferFailures` entry. A TRANSFER record
 *   of the new owner is added PENDING_VERIFICATION; the verified ownership and
 *   the vehicle (still VERIFIED, same managing party) are left as they are;
 *   answered 201. Bodies are kept in `ownershipTransferBodies`.
 *
 * - lists a vehicle's operating agreements
 *   (`GET /api/vehicles/{id}/operating-agreements`) like
 *   AgreementHandler.ListForVehicleAsync: a bare 404 for an id that is not a
 *   GUID, 401, 400 `Paging.Invalid` (page 1–100000, size 1–100, defaults 1
 *   and 20), 400 `Agreement.StatusInvalid` (a status code, any case, spaces
 *   ignored), 404 `Vehicle.NotFound` without a relation; then the managing
 *   party with VEHICLES.AGREEMENT.READ sees every agreement, anyone else
 *   only those it is a party to (`agreementParties`), else 403
 *   `Vehicle.Forbidden`; only then an `agreementListFailures` entry.
 *   Filtered on the stored status, newest start date first (then created).
 *   Each query string is kept in `agreementListQueries`.
 * - reads one agreement (`GET …/operating-agreements/{agreementId}`) like
 *   AgreementHandler.GetAsync: a bare 404 for ids that are not GUIDs, 401,
 *   404 `Vehicle.NotFound` without a relation, 404 `Agreement.NotFound`
 *   for an agreement not of this vehicle, 403 `Vehicle.Forbidden` for one
 *   the caller may not read (as above); only then an
 *   `agreementDetailFailures` entry. Paths are kept in
 *   `agreementDetailRequests`.
 *   The agreements come from `vehicleAgreements` (by vehicle id), returned
 *   as stored: `canTerminate` is the test's value, never computed here.
 *   A party of an agreement (`agreementParties`, `agreementPartyRoles`)
 *   reads it, and the vehicle's agreements it is party to, without any
 *   relation to the vehicle (GetAsync loads the vehicle without requiring
 *   access); the same holds for terminating it (`agreementTerminators`).
 * - lists the caller's agreements across vehicles
 *   (`GET /api/vehicle-operating-agreements`) like
 *   AgreementHandler.ListMineAsync: 401, 400 `Paging.Invalid`, 400
 *   `Agreement.StatusInvalid`, 400 `Agreement.RoleInvalid` (not OWNER or
 *   OPERATOR, any case, spaces ignored), in that order; only then a
 *   `myAgreementFailures` entry. Every agreement of `vehicleAgreements` the
 *   caller is party to on the asked side (`agreementPartyRoles`), with the
 *   status as stored, newest created first (then id), carrying the
 *   vehicle's `vehicleCode` and `licensePlate` (from `vehicleDetails`, else
 *   any user's vehicle summary). Query strings are kept in
 *   `myAgreementQueries`.
 *
 * - looks up one user (`GET /api/identity/user-lookup`) like
 *   UserLookupController and LookupUserHandler: 401; then model validation
 *   (400 without an errorCode): an id that is not a GUID, an e-mail over 254
 *   or a phone over 32 characters, then not exactly one of email/phoneNumber
 *   or not exactly one of vehicleId/organizationId; then the vehicle context
 *   as for creating an agreement (VehicleLoader.ForManagerChangeAsync with
 *   AGREEMENT.MANAGE): 404 `Vehicle.NotFound`, 403 `Vehicle.Forbidden`
 *   (not the managing party, or without the permission), 422
 *   `Vehicle.PartyNotActive` (`inactiveManagerVehicles`); then 400
 *   `User.LookupIdentifierInvalid` (EmailAddress / PhoneNumber rules); then
 *   404 `User.NotFound` for an unknown **or suspended** account of
 *   `lookupUsers`; only then a `userLookupFailures` entry. Answers only
 *   `{ id, fullName }`. The `organizationId` context (driver affiliations)
 *   is not modelled: 501. Query strings are kept in `userLookupQueries`.
 * - searches the organization directory (`GET /api/organization-directory`)
 *   like OrganizationDirectoryController and
 *   SearchOrganizationDirectoryHandler: 401; model validation (400): missing
 *   or non-GUID vehicleId, page/pageSize not an Int32, type over 40
 *   characters; the vehicle context (as above); 400
 *   `OrganizationDirectory.SearchInvalid` (trimmed search shorter than 2 or
 *   over 100), `Organization.TypeInvalid` (any case, spaces ignored),
 *   `Paging.Invalid` (page 1–100000, size 1–20, defaults 1 and 20); only
 *   then a `directoryFailures` entry. ACTIVE organizations of
 *   `directoryOrganizations` whose code starts with, or name contains, the
 *   search (case ignored), by name then id; only id, code, name and type.
 *   Query strings are kept in `directoryQueries`.
 *
 * - creates an operating agreement (`POST /api/vehicles/{id}/operating-agreements`)
 *   like AgreementHandler.CreateAsync and Vehicle.CreateOperatingAgreement:
 *   a bare 404 for an id that is not a GUID, 401, model binding of
 *   CreateOperatingAgreementRequest (400 `AgreementType` / `StartDate` when
 *   missing, `$.startDate` / `$.endDate` when not real dates, `$.operator…Id`
 *   / `$.agreementDocumentId` when not GUIDs), 400 `Agreement.TypeInvalid`
 *   before the vehicle is read, the vehicle check (404 `Vehicle.NotFound`, 403
 *   `Vehicle.Forbidden` without the managing relation and AGREEMENT.MANAGE,
 *   422 `Vehicle.PartyNotActive`); then the operator: OWNER_OPERATED without
 *   any operator field takes the managing party (`agreementManagingParties`,
 *   else the verified owner); otherwise 400 `Party.TypeInvalid` (not USER /
 *   ORGANIZATION with exactly its non-empty id) and 400 `Party.NotFound` (a
 *   user other than the signed-in one, `accounts`, ACTIVE `lookupUsers`,
 *   `activeTransferUsers`; an organization other than the ACTIVE ones given,
 *   ACTIVE `directoryOrganizations`, `activeTransferOrganizations`); 400
 *   `Document.NotUsable` for any document; then 422 `Vehicle.Decommissioned`,
 *   `Agreement.OwnershipNotVerified` (no VERIFIED record),
 *   `Agreement.OperatorInvalid` (OWNER_OPERATED not naming the owner, or
 *   another type naming it), `Agreement.DatesInvalid`,
 *   `Agreement.StartsBeforeOwnership`, in the domain's order; only then an
 *   `agreementCreateFailures` entry (with `applied: true` the draft is
 *   created first: an answer lost after the server committed). The DRAFT is
 *   added to `vehicleAgreements` (so the list and detail routes return it)
 *   with `canTerminate: true` (AgreementTermination.CanTerminate: the
 *   creator holds AGREEMENT.MANAGE in the active managing party, and a draft
 *   is terminable); answered 201. Bodies are kept in `agreementCreateBodies`.
 * - submits a draft (`POST …/operating-agreements/{agreementId}/submit`) like
 *   AgreementHandler.SubmitAsync and Vehicle.SubmitOperatingAgreement: a bare
 *   404 for ids that are not GUIDs, 401, the vehicle check (as above), 404
 *   `Agreement.NotFound`, then 422 `Vehicle.Decommissioned`,
 *   `Agreement.OwnerChanged` (the agreement's owner is not the verified
 *   owner), `Agreement.AlreadyEnded` (end date before today in UTC),
 *   `Agreement.Conflict` (another ACTIVE agreement overlapping its period,
 *   unless both are SERVICE_CONTRACT), `Agreement.NotDraft`, in the domain's
 *   order; only then an `agreementSubmitFailures` entry (`applied` as
 *   above). The agreement becomes PENDING_VERIFICATION with `submittedAt`;
 *   answered 200. Paths are kept in `agreementSubmitRequests`.
 * - terminates an agreement (`POST …/operating-agreements/{agreementId}/terminate`)
 *   like AgreementHandler.TerminateAsync and Vehicle.TerminateOperatingAgreement:
 *   a bare 404 for ids that are not GUIDs, 401, model binding of ReasonRequest
 *   (400 without a body, `$.reason` when not a string, `Reason` over 500
 *   characters); 404 `Vehicle.NotFound` without a relation, 404
 *   `Agreement.NotFound`; the grant (AgreementTermination.GrantFor): the
 *   managing party with AGREEMENT.MANAGE first, else a party of the agreement
 *   listed in `agreementTerminators`, else 403 `Vehicle.Forbidden`; 422
 *   `Vehicle.PartyNotActive` for a managing party in `inactiveManagerVehicles`;
 *   then 422 `Vehicle.Decommissioned`, `Agreement.NotTerminable` (not DRAFT,
 *   PENDING_VERIFICATION or ACTIVE as of today in UTC), `Agreement.ReasonInvalid`
 *   (a control character left after whitespace is collapsed), in the domain's
 *   order; only then an `agreementTerminateFailures` entry (`applied` as
 *   above). The agreement becomes TERMINATED with `terminatedAt`, the
 *   collapsed reason (null when blank) and `canTerminate: false`; answered
 *   200. Paths are kept in `agreementTerminateRequests`, bodies in
 *   `agreementTerminateBodies`.
 *
 * Its own checks are written independently of the app's, so they cannot
 * agree with it by construction.
 * It records what the application sent and the tokens it issued.
 */
export class FakeApi {
  readonly loginBodies: unknown[] = [];
  readonly refreshBodies: unknown[] = [];
  readonly logoutBodies: unknown[] = [];
  readonly organizationAuthHeaders: (string | undefined)[] = [];
  /** Every access and refresh token issued, to check they never leak. */
  readonly issuedTokens: string[] = [];
  /** User id of each access token issued. */
  private readonly tokenOwners = new Map<string, string>();
  /** Answer refresh-token with 401 and the memberships request with 401 (session revoked server-side). */
  revokeSession = false;
  /** Answer refresh-token with this status (e.g. 503) instead of handling it. */
  refreshFailure: number | null = null;
  /**
   * Statuses to answer the next organization list page requests with, one
   * each. The header's memberships request (`pageSize=100`, sent by
   * `OrganizationContext`) is never failed by this, so tests do not depend on
   * which of the two is sent first.
   */
  readonly listFailures: number[] = [];
  /** Statuses to answer the next `POST /api/organizations` requests with, one each. */
  readonly createFailures: number[] = [];
  /**
   * Statuses to answer the next successful creations with, one each: the
   * organization IS created, but the answer is that status (a lost response
   * or a failure after the commit).
   */
  readonly createdButFailed: number[] = [];
  /** Statuses to answer the next `GET /api/organizations/{id}` requests with, one each. */
  readonly profileFailures: number[] = [];
  /** Id of each `GET /api/organizations/{id}` received, in order. */
  readonly profileRequests: string[] = [];
  /**
   * Answers for the next `PUT /api/organizations/{id}` requests that pass
   * every check (401, 404, 403, 422, 400 come first, as in the API), one each
   * (e.g. 409 `Organization.ConcurrentModification`). Without `applied` the
   * organization is left unchanged; with `applied` the update IS made first
   * (a lost or failed answer after the commit).
   */
  readonly updateFailures: {
    status: number;
    errorCode?: string;
    applied?: boolean;
  }[] = [];
  /** Body of each `PUT /api/organizations/{id}` received, in order. */
  readonly updateBodies: Record<string, unknown>[] = [];
  /** The members of each organization, by organization id (any order). */
  readonly membersByOrganization: Record<
    string,
    readonly OrganizationMember[]
  > = {};
  /**
   * Answers for the next members requests that pass every check (401, 404,
   * 403, 400 come first, as in the API), one each, instead of the list.
   */
  readonly memberFailures: { status: number; errorCode?: string }[] = [];
  /** Query string of each members request received, in order. */
  readonly memberListQueries: string[] = [];
  /**
   * Answers for the next member detail requests that pass every check (401,
   * 404, 403 come first, as in the API), one each, instead of the member.
   */
  readonly memberDetailFailures: { status: number; errorCode?: string }[] = [];
  /** Path of each member detail request received, in order. */
  readonly memberDetailRequests: string[] = [];
  /**
   * Answers for the next status changes that pass every check, one each.
   * Without `applied` the member is left unchanged; with it the change IS
   * made first (a lost or failed answer after the commit).
   */
  readonly memberStatusFailures: {
    status: number;
    errorCode?: string;
    applied?: boolean;
  }[] = [];
  /** Method and path of each status change received, in order. */
  readonly memberStatusRequests: string[] = [];
  /** Path of each roles request received, in order. */
  readonly roleRequests: string[] = [];
  /**
   * Answers for the next role changes that pass every check, one each, like
   * `memberStatusFailures` (`applied`: the change IS made first).
   */
  readonly roleChangeFailures: {
    status: number;
    errorCode?: string;
    applied?: boolean;
  }[] = [];
  /** Method and path of each role change received, in order. */
  readonly roleChangeRequests: string[] = [];
  /** The invitations of each organization, by organization id (any order). */
  readonly invitationsByOrganization: Record<
    string,
    readonly OrganizationInvitation[]
  > = {};
  /** Query string of each invitations list request received, in order. */
  readonly invitationListQueries: string[] = [];
  /** Answers for the next list requests that pass every check, one each. */
  readonly invitationListFailures: { status: number; errorCode?: string }[] =
    [];
  /** Body of each create request received, in order. */
  readonly invitationBodies: Record<string, unknown>[] = [];
  /**
   * Answers for the next creates that pass every check, one each. With
   * `applied` the invitation IS created first (its token then lost).
   */
  readonly invitationCreateFailures: {
    status: number;
    errorCode?: string;
    applied?: boolean;
  }[] = [];
  /** Path of each revoke request received, in order. */
  readonly invitationRevokeRequests: string[] = [];
  /** Like `invitationCreateFailures`, for revocations. */
  readonly invitationRevokeFailures: {
    status: number;
    errorCode?: string;
    applied?: boolean;
  }[] = [];
  /** Every invitation token issued, to check they never leak. */
  readonly issuedInvitationTokens: string[] = [];
  /** Profile changes made through the API, by organization id. */
  private readonly edits = new Map<string, Partial<Organization>>();
  /** Body of each `POST /api/organizations` received, in order. */
  readonly createBodies: Record<string, unknown>[] = [];
  /** Organizations created through the API, with their creator. */
  private readonly created: { owner: string; organization: Organization }[] =
    [];
  /** Query string of each `GET /api/organizations` answered, in order. */
  readonly organizationListQueries: string[] = [];
  /**
   * The vehicles each user (by id) manages or operates, with their relation,
   * as the API's read store would find them. Nobody has any by default.
   */
  readonly vehiclesByUser: Record<string, VehicleSummary[]> = {};
  /**
   * Full vehicles by id for `GET /api/vehicles/{id}`. A vehicle in
   * `vehiclesByUser` without an entry here is read as `aVehicle` with
   * that summary's fields.
   */
  readonly vehicleDetails: Record<string, Vehicle> = {};
  /**
   * Vehicles (by id) each user is related to but may not read (an
   * organization role without VEHICLE.READ): 403 `Vehicle.Forbidden`.
   */
  readonly unreadableVehicles: Record<string, string[]> = {};
  /**
   * The permissions the API lists for a user (by id) on a vehicle (by id),
   * when they differ from the default: every code for a MANAGER relation (an
   * active managing party with OWNER or ADMIN rights), the read codes for an
   * OPERATOR. `vehicleDetails` entries never decide them.
   */
  readonly vehiclePermissions: Record<string, Record<string, string[]>> = {};
  /** Ids of every `GET /api/vehicles/{id}`, in order. */
  readonly vehicleDetailRequests: string[] = [];
  /** Failures for detail requests that pass every check, in order. */
  readonly vehicleDetailFailures: { status: number; errorCode?: string }[] = [];
  /** The master data `GET /api/vehicle-types` returns. */
  vehicleMasterData: VehicleMasterData = SEEDED_VEHICLE_MASTER_DATA;
  /** Query strings of every `GET /api/vehicles`, in order. */
  readonly vehicleListQueries: string[] = [];
  /** Failures for list requests that pass every check, in order. */
  readonly vehicleListFailures: { status: number; errorCode?: string }[] = [];
  /** Bodies of every `POST /api/vehicles`, in order. */
  readonly vehicleRegisterBodies: unknown[] = [];
  /**
   * Failures for registrations that pass every check, in order. With
   * `applied: true` the vehicle is registered first (the answer is lost
   * after the server committed).
   */
  readonly vehicleRegisterFailures: {
    status: number;
    errorCode?: string;
    applied?: boolean;
  }[] = [];
  /** Bodies of every `PUT /api/vehicles/{id}`, in order. */
  readonly vehicleUpdateBodies: unknown[] = [];
  /**
   * Failures for updates that pass every check, in order. With
   * `applied: true` the vehicle is updated first (the answer is lost after
   * the server committed).
   */
  readonly vehicleUpdateFailures: {
    status: number;
    errorCode?: string;
    applied?: boolean;
  }[] = [];
  /** Bodies of every `POST /api/vehicles/{id}/status`, in order. */
  readonly vehicleStatusBodies: unknown[] = [];
  /**
   * Failures for status changes that pass every check, in order. With
   * `applied: true` the status is changed first (the answer is lost after
   * the server committed).
   */
  readonly vehicleStatusFailures: {
    status: number;
    errorCode?: string;
    applied?: boolean;
  }[] = [];
  /** Vehicles (by id) whose managing party is not active (422). */
  readonly inactiveManagerVehicles: string[] = [];
  /**
   * The ownership records of each vehicle (by id, any order). A vehicle without
   * an entry gets one made from its ownership status when first read.
   */
  readonly vehicleOwnerships: Record<string, VehicleOwnership[]> = {};
  /** Query strings of every `GET /api/vehicles/{id}/ownerships`, in order. */
  readonly ownershipHistoryQueries: string[] = [];
  /** Vehicle ids of every `GET /api/vehicles/{id}/ownerships/current`, in order. */
  readonly ownershipCurrentRequests: string[] = [];
  /**
   * Failures for the next history reads, after the API's own checks; with
   * `pageSize`, only for a read asking that page size.
   */
  readonly ownershipHistoryFailures: {
    status: number;
    errorCode?: string;
    pageSize?: number;
  }[] = [];
  /** Failures for the next current-ownership reads, after its own checks. */
  readonly ownershipCurrentFailures: { status: number; errorCode?: string }[] =
    [];
  /** Bodies of every `POST /api/vehicles/{id}/ownerships`, in order. */
  readonly ownershipClaimBodies: unknown[] = [];
  /**
   * Failures for claims that pass every check, in order. With `applied: true`
   * the claim is created first (the answer is lost after the server
   * committed).
   */
  readonly ownershipClaimFailures: {
    status: number;
    errorCode?: string;
    applied?: boolean;
  }[] = [];
  /** Bodies of every `POST …/ownerships/transfers`, in order. */
  readonly ownershipTransferBodies: unknown[] = [];
  /**
   * Failures for transfers that pass every check, in order. With
   * `applied: true` the transfer is created first (the answer is lost after
   * the server committed).
   */
  readonly ownershipTransferFailures: {
    status: number;
    errorCode?: string;
    applied?: boolean;
  }[] = [];
  /** More existing, active users a transfer may name. */
  readonly activeTransferUsers: string[] = [];
  /** More existing, active organizations a transfer may name. */
  readonly activeTransferOrganizations: string[] = [];
  /** Paths of every `POST …/ownerships/{ownershipId}/withdraw`, in order. */
  readonly ownershipWithdrawRequests: string[] = [];
  /**
   * Failures for withdrawals that pass every check, in order. With
   * `applied: true` the record is withdrawn first (the answer is lost after
   * the server committed).
   */
  readonly ownershipWithdrawFailures: {
    status: number;
    errorCode?: string;
    applied?: boolean;
  }[] = [];
  /**
   * The operating agreements of each vehicle (by id, any order), as the API
   * would answer them today (status as of today, `canTerminate` for the
   * caller who reads them).
   */
  readonly vehicleAgreements: Record<string, VehicleAgreement[]> = {};
  /**
   * The agreements (by id) each user (by id) is a party to with
   * VEHICLES.AGREEMENT.READ, as owner or operator (AgreementPartyGrant): what
   * a caller who is not the managing party may read.
   */
  readonly agreementParties: Record<string, string[]> = {};
  /**
   * The side(s) each user (by id) is party to each agreement (by id) on, with
   * VEHICLES.AGREEMENT.READ (themselves or an organization of theirs): what
   * `GET /api/vehicle-operating-agreements` lists, by `role`. An agreement
   * here is readable like one in `agreementParties`.
   */
  readonly agreementPartyRoles: Record<
    string,
    Record<string, ('OWNER' | 'OPERATOR')[]>
  > = {};
  /** Query strings of every `GET /api/vehicle-operating-agreements`, in order. */
  readonly myAgreementQueries: string[] = [];
  /** Failures for the next cross-vehicle lists, after the API's own checks. */
  readonly myAgreementFailures: { status: number; errorCode?: string }[] = [];
  /** Query strings of every `GET …/operating-agreements`, in order. */
  readonly agreementListQueries: string[] = [];
  /** Failures for the next agreement lists, after the API's own checks. */
  readonly agreementListFailures: { status: number; errorCode?: string }[] = [];
  /** Paths of every `GET …/operating-agreements/{agreementId}`, in order. */
  readonly agreementDetailRequests: string[] = [];
  /** Failures for the next agreement reads, after the API's own checks. */
  readonly agreementDetailFailures: { status: number; errorCode?: string }[] =
    [];
  /** Bodies of every `POST …/operating-agreements`, in order. */
  readonly agreementCreateBodies: unknown[] = [];
  /**
   * Failures for creates that pass every check, in order. With
   * `applied: true` the draft is created first (the answer is lost after the
   * server committed).
   */
  readonly agreementCreateFailures: {
    status: number;
    errorCode?: string;
    applied?: boolean;
  }[] = [];
  /** Paths of every `POST …/operating-agreements/{id}/submit`, in order. */
  readonly agreementSubmitRequests: string[] = [];
  /** Failures for submits that pass every check (`applied` as above). */
  readonly agreementSubmitFailures: {
    status: number;
    errorCode?: string;
    applied?: boolean;
  }[] = [];
  /**
   * The agreements (by id) each user (by id) may terminate as a party of the
   * agreement holding VEHICLES.AGREEMENT.MANAGE there (not as the managing
   * party, which is checked first).
   */
  readonly agreementTerminators: Record<string, string[]> = {};
  /** Paths of every `POST …/operating-agreements/{id}/terminate`, in order. */
  readonly agreementTerminateRequests: string[] = [];
  /** Bodies of every `POST …/operating-agreements/{id}/terminate`, in order. */
  readonly agreementTerminateBodies: unknown[] = [];
  /** Failures for terminations that pass every check (`applied` as above). */
  readonly agreementTerminateFailures: {
    status: number;
    errorCode?: string;
    applied?: boolean;
  }[] = [];
  /**
   * The managing party of a vehicle (by id), when it is not the verified
   * owner: what an OWNER_OPERATED create without operator fields names.
   */
  readonly agreementManagingParties: Record<
    string,
    { type: 'USER' | 'ORGANIZATION'; id: string }
  > = {};
  /**
   * The accounts the user lookup can find, any status: a SUSPENDED one is
   * answered like an unknown one.
   */
  readonly lookupUsers: {
    id: string;
    fullName: string;
    email: string | null;
    phoneNumber: string | null;
    status: 'ACTIVE' | 'SUSPENDED';
  }[] = [];
  /** Query strings of every `GET /api/identity/user-lookup`, raw, in order. */
  readonly userLookupQueries: string[] = [];
  /** Failures for the next user lookups, after the API's own checks. */
  readonly userLookupFailures: { status: number; errorCode?: string }[] = [];
  /** The organizations the directory searches, any status. */
  readonly directoryOrganizations: Pick<
    Organization,
    | 'id'
    | 'organizationCode'
    | 'organizationName'
    | 'organizationType'
    | 'status'
  >[] = [];
  /** Query strings of every `GET /api/organization-directory`, raw, in order. */
  readonly directoryQueries: string[] = [];
  /** Failures for the next directory searches, after the API's own checks. */
  readonly directoryFailures: { status: number; errorCode?: string }[] = [];
  /** Plates already registered by someone the caller cannot see. */
  readonly takenPlates: string[] = [];
  /** How many times the master data was requested. */
  masterDataRequests = 0;
  /** Statuses to answer master data requests with, in order. */
  readonly masterDataFailures: number[] = [];
  private currentRefreshToken: string | null = null;
  private issued = 0;
  /** The account of the browser's session (the cookie). */
  private sessionUser: UserAccount;

  constructor(
    private readonly user: UserAccount,
    private readonly organizations: readonly Organization[] = [],
    private readonly accounts: Readonly<Record<string, UserAccount>> = {},
    private readonly organizationsByUser: Readonly<
      Record<string, readonly Organization[]>
    > = {},
  ) {
    this.sessionUser = user;
  }

  async install(page: Page): Promise<void> {
    await page.route('**/api/**', (route) => this.handle(page, route));
  }

  private async handle(page: Page, route: Route): Promise<void> {
    const request = route.request();
    const path = new URL(request.url()).pathname;

    if (path.startsWith('/api/auth/')) {
      const headers = await request.allHeaders();
      const body = request.postDataJSON() as Record<string, unknown> | null;
      if (headers['x-fp-client'] !== 'browser') {
        return problem(route, 400, 'Auth.ClientModeInvalid');
      }
      if (!headers['content-type']?.startsWith('application/json')) {
        return problem(route, 415, 'Auth.BrowserContentTypeInvalid');
      }
      if (body && 'refreshToken' in body) {
        return problem(route, 400, 'Auth.RefreshTokenNotAllowedInBody');
      }
      const cookie = readCookie(headers['cookie'], REFRESH_COOKIE);

      if (path === '/api/auth/login') {
        this.loginBodies.push(body);
        const identifier = String(body?.['identifier'] ?? '');
        this.sessionUser = this.accounts[identifier] ?? this.user;
        return this.issueTokens(page, route);
      }
      if (path === '/api/auth/refresh-token') {
        this.refreshBodies.push(body);
        if (this.refreshFailure !== null) {
          return problem(route, this.refreshFailure);
        }
        if (
          this.revokeSession ||
          !cookie ||
          cookie !== this.currentRefreshToken
        ) {
          await this.deleteCookie(page);
          return problem(route, 401, 'Auth.InvalidRefreshToken');
        }
        return this.issueTokens(page, route);
      }
      if (path === '/api/auth/logout') {
        this.logoutBodies.push(body);
        this.currentRefreshToken = null;
        await this.deleteCookie(page);
        return route.fulfill({ status: 204 });
      }
    }
    if (path === '/api/identity/user-lookup' && request.method() === 'GET') {
      return this.lookupUser(route);
    }
    if (path === '/api/organization-directory' && request.method() === 'GET') {
      return this.searchDirectory(route);
    }
    if (path === '/api/vehicle-types' && request.method() === 'GET') {
      return this.vehicleTypes(route);
    }
    if (path === '/api/vehicles' && request.method() === 'GET') {
      return this.listVehicles(route);
    }
    if (path === '/api/vehicles' && request.method() === 'POST') {
      return this.registerVehicle(route);
    }
    const vehicle = /^\/api\/vehicles\/([^/]+)$/.exec(path);
    if (vehicle && request.method() === 'GET') {
      return this.getVehicle(route, decodeURIComponent(vehicle[1]));
    }
    if (vehicle && request.method() === 'PUT') {
      return this.updateVehicle(route, decodeURIComponent(vehicle[1]));
    }
    const ownerships =
      /^\/api\/vehicles\/([^/]+)\/ownerships(\/current)?$/.exec(path);
    if (ownerships && request.method() === 'GET') {
      const vehicleId = decodeURIComponent(ownerships[1]);
      return ownerships[2]
        ? this.currentOwnership(route, vehicleId)
        : this.ownershipHistory(route, vehicleId);
    }
    if (ownerships && !ownerships[2] && request.method() === 'POST') {
      return this.claimOwnership(route, decodeURIComponent(ownerships[1]));
    }
    const transfers = /^\/api\/vehicles\/([^/]+)\/ownerships\/transfers$/.exec(
      path,
    );
    if (transfers && request.method() === 'POST') {
      return this.transferOwnership(route, decodeURIComponent(transfers[1]));
    }
    const withdraw =
      /^\/api\/vehicles\/([^/]+)\/ownerships\/([^/]+)\/withdraw$/.exec(path);
    if (withdraw && request.method() === 'POST') {
      this.ownershipWithdrawRequests.push(path);
      return this.withdrawOwnership(
        route,
        decodeURIComponent(withdraw[1]),
        decodeURIComponent(withdraw[2]),
      );
    }
    if (
      path === '/api/vehicle-operating-agreements' &&
      request.method() === 'GET'
    ) {
      return this.listMyAgreements(route);
    }
    const agreements =
      /^\/api\/vehicles\/([^/]+)\/operating-agreements(?:\/([^/]+))?$/.exec(
        path,
      );
    if (agreements && request.method() === 'GET') {
      const vehicleId = decodeURIComponent(agreements[1]);
      if (agreements[2] === undefined) {
        return this.listAgreements(route, vehicleId);
      }
      this.agreementDetailRequests.push(path);
      return this.getAgreement(
        route,
        vehicleId,
        decodeURIComponent(agreements[2]),
      );
    }
    if (
      agreements &&
      agreements[2] === undefined &&
      request.method() === 'POST'
    ) {
      this.agreementCreateBodies.push(request.postDataJSON());
      return this.createAgreement(route, decodeURIComponent(agreements[1]));
    }
    const submit =
      /^\/api\/vehicles\/([^/]+)\/operating-agreements\/([^/]+)\/submit$/.exec(
        path,
      );
    if (submit && request.method() === 'POST') {
      this.agreementSubmitRequests.push(path);
      return this.submitAgreement(
        route,
        decodeURIComponent(submit[1]),
        decodeURIComponent(submit[2]),
      );
    }
    const terminate =
      /^\/api\/vehicles\/([^/]+)\/operating-agreements\/([^/]+)\/terminate$/.exec(
        path,
      );
    if (terminate && request.method() === 'POST') {
      this.agreementTerminateRequests.push(path);
      this.agreementTerminateBodies.push(request.postData());
      return this.terminateAgreement(
        route,
        decodeURIComponent(terminate[1]),
        decodeURIComponent(terminate[2]),
      );
    }
    const vehicleStatus = /^\/api\/vehicles\/([^/]+)\/status$/.exec(path);
    if (vehicleStatus && request.method() === 'POST') {
      return this.changeVehicleStatus(
        route,
        decodeURIComponent(vehicleStatus[1]),
      );
    }
    if (path === '/api/organizations') {
      this.organizationAuthHeaders.push(request.headers()['authorization']);
      if (this.revokeSession) {
        return route.fulfill({ status: 401 });
      }
      if (request.method() === 'POST') {
        return this.createOrganization(route);
      }
      const url = new URL(request.url());
      const isMemberships = url.searchParams.get('pageSize') === '100';
      const failure = isMemberships ? undefined : this.listFailures.shift();
      if (failure) {
        return problem(route, failure);
      }
      const owner = this.ownerOf(request.headers()['authorization']);
      const all = owner ? this.organizationsOf(owner) : this.organizations;
      // Like ListMyOrganizationsHandler: an optional type filter (trimmed,
      // case-insensitive, 400 Organization.TypeInvalid when unknown), then
      // PageRequest (page 1..100000, page size 1..100, default 20), sorted by
      // name then id (OrganizationReadStore).
      const type = url.searchParams.get('type')?.trim().toUpperCase() || null;
      if (type && !(OrganizationTypes as readonly string[]).includes(type)) {
        return problem(route, 400, 'Organization.TypeInvalid');
      }
      const page = Number(url.searchParams.get('page') ?? 1);
      const pageSize = Number(url.searchParams.get('pageSize') ?? 20);
      if (
        !(Number.isInteger(page) && page >= 1 && page <= 100_000) ||
        !(Number.isInteger(pageSize) && pageSize >= 1 && pageSize <= 100)
      ) {
        return problem(route, 400, 'Paging.Invalid');
      }
      const matching = (
        type ? all.filter((o) => o.organizationType === type) : all
      )
        .slice()
        .sort(
          (a, b) =>
            a.organizationName.localeCompare(b.organizationName, undefined, {
              sensitivity: 'base',
            }) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
        );
      this.organizationListQueries.push(url.search);
      return route.fulfill({
        json: aPage(
          matching.slice((page - 1) * pageSize, page * pageSize),
          page,
          pageSize,
          matching.length,
        ),
      });
    }
    const roles = /^\/api\/organizations\/([^/]+)\/roles$/.exec(path);
    if (roles && request.method() === 'GET') {
      this.roleRequests.push(path);
      return this.listRoles(route, decodeURIComponent(roles[1]));
    }
    const invitations = /^\/api\/organizations\/([^/]+)\/invitations$/.exec(
      path,
    );
    if (
      invitations &&
      (request.method() === 'GET' || request.method() === 'POST')
    ) {
      if (!GUID.test(invitations[1])) {
        return route.fulfill({ status: 404 }); // No route matches (`:guid`).
      }
      const organizationId = decodeURIComponent(invitations[1]);
      return request.method() === 'GET'
        ? this.listInvitations(route, organizationId)
        : this.createInvitation(route, organizationId);
    }
    const revoke =
      /^\/api\/organizations\/([^/]+)\/invitations\/([^/]+)\/revoke$/.exec(
        path,
      );
    if (revoke && request.method() === 'POST') {
      this.invitationRevokeRequests.push(path);
      if (!GUID.test(revoke[1]) || !GUID.test(revoke[2])) {
        return route.fulfill({ status: 404 }); // No route matches (`:guid`).
      }
      return this.revokeInvitation(
        route,
        decodeURIComponent(revoke[1]),
        decodeURIComponent(revoke[2]),
      );
    }
    const roleChange =
      /^\/api\/organizations\/([^/]+)\/members\/([^/]+)\/roles\/([^/]+)$/.exec(
        path,
      );
    if (
      roleChange &&
      (request.method() === 'PUT' || request.method() === 'DELETE')
    ) {
      this.roleChangeRequests.push(`${request.method()} ${path}`);
      if (!GUID.test(roleChange[1]) || !GUID.test(roleChange[2])) {
        return route.fulfill({ status: 404 }); // No route matches (`:guid`).
      }
      return this.changeMemberRole(
        route,
        decodeURIComponent(roleChange[1]),
        decodeURIComponent(roleChange[2]),
        decodeURIComponent(roleChange[3]),
        request.method() === 'PUT',
      );
    }
    const statusChange =
      /^\/api\/organizations\/([^/]+)\/members\/([^/]+)(\/suspend|\/reactivate)?$/.exec(
        path,
      );
    const change =
      statusChange && request.method() === 'POST' && statusChange[3]
        ? statusChange[3] === '/suspend'
          ? 'suspend'
          : 'reactivate'
        : statusChange && request.method() === 'DELETE' && !statusChange[3]
          ? 'remove'
          : null;
    if (statusChange && change) {
      this.memberStatusRequests.push(`${request.method()} ${path}`);
      if (!GUID.test(statusChange[1]) || !GUID.test(statusChange[2])) {
        return route.fulfill({ status: 404 }); // No route matches (`:guid`).
      }
      return this.changeMemberStatus(
        route,
        decodeURIComponent(statusChange[1]),
        decodeURIComponent(statusChange[2]),
        change,
      );
    }
    const member = /^\/api\/organizations\/([^/]+)\/members\/([^/]+)$/.exec(
      path,
    );
    if (member && request.method() === 'GET') {
      this.memberDetailRequests.push(path);
      if (!GUID.test(member[1]) || !GUID.test(member[2])) {
        return route.fulfill({ status: 404 }); // No route matches (`:guid`).
      }
      return this.getMember(
        route,
        decodeURIComponent(member[1]),
        decodeURIComponent(member[2]),
      );
    }
    const members = /^\/api\/organizations\/([^/]+)\/members$/.exec(path);
    if (members && request.method() === 'GET') {
      return this.listMembers(route, decodeURIComponent(members[1]));
    }
    const profile = /^\/api\/organizations\/([^/]+)$/.exec(path);
    if (profile && request.method() === 'GET') {
      return this.getOrganization(route, decodeURIComponent(profile[1]));
    }
    if (profile && request.method() === 'PUT') {
      return this.updateOrganization(route, decodeURIComponent(profile[1]));
    }
    return problem(route, 404);
  }

  /**
   * Like GetOrganizationHandler: the profile with the caller's membership, or
   * 404 `Organization.NotFound` for anyone who is not an active member.
   */
  private getOrganization(route: Route, organizationId: string) {
    const request = route.request();
    this.profileRequests.push(organizationId);
    const failure = this.profileFailures.shift();
    if (failure) {
      return problem(route, failure);
    }
    const owner = this.ownerOf(request.headers()['authorization']);
    if (!owner) {
      return route.fulfill({ status: 401 });
    }
    const organization = this.organizationsOf(owner).find(
      (o) => o.id === organizationId,
    );
    return organization
      ? route.fulfill({ json: organization })
      : problem(route, 404, 'Organization.NotFound');
  }

  /** The organizations `owner` is an active member of, with their latest profile. */
  private organizationsOf(owner: string): readonly Organization[] {
    return [
      ...(this.organizationsByUser[owner] ?? this.organizations),
      ...this.created
        .filter((entry) => entry.owner === owner)
        .map((entry) => entry.organization),
    ].map((o) => ({ ...o, ...this.edits.get(o.id) }));
  }

  /** Like GetMemberHandler (see the class comment). */
  private getMember(route: Route, organizationId: string, memberId: string) {
    const owner = this.ownerOf(route.request().headers()['authorization']);
    if (!owner) {
      return route.fulfill({ status: 401 });
    }
    const organization = this.organizationsOf(owner).find(
      (o) => o.id === organizationId,
    );
    if (!organization) {
      return problem(route, 404, 'Organization.NotFound');
    }
    const own =
      organization.membership.memberId.toLowerCase() === memberId.toLowerCase();
    if (
      !own &&
      !organization.membership.permissions.includes('ORGANIZATIONS.MEMBER.READ')
    ) {
      return problem(route, 403, 'Organization.Forbidden');
    }
    const found = (this.membersByOrganization[organizationId] ?? []).find(
      (m) => m.id.toLowerCase() === memberId.toLowerCase(),
    );
    if (!found) {
      return problem(route, 404, 'OrganizationMember.NotFound');
    }
    const failure = this.memberDetailFailures.shift();
    if (failure) {
      return problem(route, failure.status, failure.errorCode);
    }
    return route.fulfill({ json: found });
  }

  /** Like ListOrganizationRolesHandler (see the class comment). */
  private listRoles(route: Route, organizationId: string) {
    const owner = this.ownerOf(route.request().headers()['authorization']);
    if (!owner) {
      return route.fulfill({ status: 401 });
    }
    if (!this.organizationsOf(owner).some((o) => o.id === organizationId)) {
      return problem(route, 404, 'Organization.NotFound');
    }
    return route.fulfill({ json: theDefaultOrganizationRoles() });
  }

  /** Like ChangeMemberStatusHandler (see the class comment). */
  private changeMemberStatus(
    route: Route,
    organizationId: string,
    memberId: string,
    change: 'suspend' | 'reactivate' | 'remove',
  ) {
    const owner = this.ownerOf(route.request().headers()['authorization']);
    if (!owner) {
      return route.fulfill({ status: 401 });
    }
    const organization = this.organizationsOf(owner).find(
      (o) => o.id === organizationId,
    );
    if (!organization) {
      return problem(route, 404, 'Organization.NotFound');
    }
    if (
      !organization.membership.permissions.includes(
        'ORGANIZATIONS.MEMBER.MANAGE',
      )
    ) {
      return problem(route, 403, 'Organization.Forbidden');
    }
    if (organization.status !== 'ACTIVE') {
      return problem(route, 422, 'Organization.NotActive');
    }
    const members = this.membersByOrganization[organizationId] ?? [];
    // `FindMember`: current (ACTIVE or SUSPENDED) members only.
    const target = members.find(
      (m) =>
        m.id.toLowerCase() === memberId.toLowerCase() && m.status !== 'REMOVED',
    );
    if (!target) {
      return problem(route, 404, 'OrganizationMember.NotFound');
    }
    if (
      target.id.toLowerCase() === organization.membership.memberId.toLowerCase()
    ) {
      return problem(route, 422, 'OrganizationMember.CannotManageSelf');
    }
    if (rankOf(organization.membership.roles) <= rankOf(target.roles)) {
      return problem(route, 403, 'OrganizationMember.NotManageable');
    }
    const refused =
      change === 'suspend' && target.status !== 'ACTIVE'
        ? 'OrganizationMember.NotActive'
        : change === 'reactivate' && target.status !== 'SUSPENDED'
          ? 'OrganizationMember.NotSuspended'
          : null;
    if (refused) {
      return problem(route, 422, refused);
    }
    // Passed every check: an injected answer applies only now.
    const failure = this.memberStatusFailures.shift();
    if (failure && !failure.applied) {
      return problem(route, failure.status, failure.errorCode);
    }
    const now = new Date().toISOString();
    const changed: OrganizationMember =
      change === 'suspend'
        ? { ...target, status: 'SUSPENDED', suspendedAt: now, updatedAt: now }
        : change === 'reactivate'
          ? { ...target, status: 'ACTIVE', suspendedAt: null, updatedAt: now }
          : { ...target, status: 'REMOVED', leftAt: now, updatedAt: now };
    this.membersByOrganization[organizationId] = members.map((m) =>
      m === target ? changed : m,
    );
    if (failure) {
      return problem(route, failure.status, failure.errorCode);
    }
    return route.fulfill({ json: changed });
  }

  /** The caller's active organization, or the API's answer refusing it. */
  private memberOf(route: Route, organizationId: string) {
    const owner = this.ownerOf(route.request().headers()['authorization']);
    if (!owner) {
      return { refusal: route.fulfill({ status: 401 }) };
    }
    const organization = this.organizationsOf(owner).find(
      (o) => o.id === organizationId,
    );
    return organization
      ? { owner, organization }
      : { refusal: problem(route, 404, 'Organization.NotFound') };
  }

  /** Like ListInvitationsHandler (see the class comment). */
  private listInvitations(route: Route, organizationId: string) {
    const url = new URL(route.request().url());
    this.invitationListQueries.push(url.search);
    if (!this.ownerOf(route.request().headers()['authorization'])) {
      return route.fulfill({ status: 401 });
    }
    // Model binding of `int? page, int? pageSize`, before the handler.
    const page = boundInt(url.searchParams.get('page'));
    const pageSize = boundInt(url.searchParams.get('pageSize'));
    if (page === 'invalid' || pageSize === 'invalid') {
      return modelInvalid(route);
    }
    const found = this.memberOf(route, organizationId);
    if (!found.organization) {
      return found.refusal;
    }
    if (
      !found.organization.membership.permissions.includes(
        'ORGANIZATIONS.INVITATION.READ',
      )
    ) {
      return problem(route, 403, 'Organization.Forbidden');
    }
    const status = url.searchParams.get('status')?.trim().toUpperCase() || null;
    if (status && !(InvitationStatuses as readonly string[]).includes(status)) {
      return problem(route, 400, 'Invitation.StatusInvalid');
    }
    // PageRequest.Create (defaults 1 and 20).
    const p = page ?? 1;
    const size = pageSize ?? 20;
    if (p < 1 || p > 100_000 || size < 1 || size > 100) {
      return problem(route, 400, 'Paging.Invalid');
    }
    const failure = this.invitationListFailures.shift();
    if (failure) {
      return problem(route, failure.status, failure.errorCode);
    }
    const now = Date.now();
    const matching = (this.invitationsByOrganization[organizationId] ?? [])
      .map((i) => ({ ...i, status: statusAt(i, now) }))
      .filter((i) => !status || i.status === status)
      .sort(
        (a, b) =>
          Date.parse(b.createdAt) - Date.parse(a.createdAt) ||
          (b.id < a.id ? -1 : b.id > a.id ? 1 : 0),
      );
    return route.fulfill({
      json: aPage(
        matching.slice((p - 1) * size, p * size),
        p,
        size,
        matching.length,
      ),
    });
  }

  /** Like CreateInvitationHandler (see the class comment). */
  private createInvitation(route: Route, organizationId: string) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(route.request().postData() || 'null');
    } catch {
      parsed = undefined; // Not JSON at all.
    }
    const body = (
      parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? parsed
        : {}
    ) as Record<string, unknown>;
    this.invitationBodies.push(body);
    if (!this.ownerOf(route.request().headers()['authorization'])) {
      return route.fulfill({ status: 401 });
    }
    // Model binding: [ApiController] requires a JSON object body whose
    // e-mail and phone bind to string? and roles to a list of string?.
    const rolesValue = body['roles'];
    if (
      body !== parsed ||
      !bindsToString(body['email']) ||
      !bindsToString(body['phoneNumber']) ||
      !(
        rolesValue === undefined ||
        rolesValue === null ||
        (Array.isArray(rolesValue) && rolesValue.every(bindsToString))
      )
    ) {
      return modelInvalid(route);
    }
    const text = (key: string) =>
      typeof body[key] === 'string' ? (body[key] as string) : '';
    const requested = Array.isArray(body['roles'])
      ? (body['roles'] as unknown[])
      : [];
    // [StringLength] / [MaxLength] on CreateInvitationRequest: model
    // validation, before the handler (so before its 404, 403 and 422).
    if (
      text('email').length > 254 ||
      text('phoneNumber').length > 32 ||
      requested.length > 7
    ) {
      return modelInvalid(route);
    }
    const found = this.memberOf(route, organizationId);
    if (!found.organization) {
      return found.refusal;
    }
    const organization = found.organization;
    if (
      !organization.membership.permissions.includes(
        'ORGANIZATIONS.INVITATION.MANAGE',
      )
    ) {
      return problem(route, 403, 'Organization.Forbidden');
    }
    if (organization.status !== 'ACTIVE') {
      return problem(route, 422, 'Organization.NotActive');
    }
    const hasEmail = !!text('email').trim();
    const hasPhone = !!text('phoneNumber').trim();
    if (hasEmail === hasPhone) {
      return problem(route, 400, 'Invitation.RecipientRequired');
    }
    const recipient = hasEmail
      ? fakeEmail(text('email'))
      : fakePhone(text('phoneNumber'));
    if (!recipient) {
      return problem(
        route,
        400,
        hasEmail
          ? 'Invitation.RecipientEmailInvalid'
          : 'Invitation.RecipientPhoneInvalid',
      );
    }
    const codes = [
      ...new Set(
        (requested.length ? requested : ['MEMBER']).map((code) =>
          typeof code === 'string' ? code.trim().toUpperCase() : null,
        ),
      ),
    ];
    const actorRank = rankOf(organization.membership.roles);
    for (const code of codes) {
      if (code === null || !(code in RANKS)) {
        return problem(route, 400, 'OrganizationRole.Unknown');
      }
      if (code === 'OWNER' || actorRank <= RANKS[code]) {
        return problem(route, 403, 'OrganizationRole.NotGrantable');
      }
    }
    const now = Date.now();
    const recipientType = hasEmail ? 'EMAIL' : 'PHONE';
    const existing = this.invitationsByOrganization[organizationId] ?? [];
    if (
      existing.some(
        (i) =>
          i.recipientType === recipientType &&
          i.recipient === recipient &&
          statusAt(i, now) === 'PENDING',
      )
    ) {
      return problem(route, 409, 'Invitation.AlreadyPending');
    }
    // Passed every check: an injected answer applies only now.
    const failure = this.invitationCreateFailures.shift();
    if (failure && !failure.applied) {
      return problem(route, failure.status, failure.errorCode);
    }
    const created = new Date(now).toISOString();
    const invitation: OrganizationInvitation = {
      id: `0193a8c0-0000-7000-8000-${String(
        Object.values(this.invitationsByOrganization).flat().length + 1,
      ).padStart(12, 'b')}`,
      organizationId,
      recipientType,
      recipient,
      roles: byRank(codes as string[]),
      status: 'PENDING',
      expiresAt: new Date(now + 7 * 24 * 3600 * 1000).toISOString(),
      invitedByUserId: found.owner,
      createdAt: created,
      respondedAt: null,
      respondedByUserId: null,
      revokedByUserId: null,
    };
    // An expired pending one for the recipient is persisted as EXPIRED.
    this.invitationsByOrganization[organizationId] = [
      ...existing.map((i) =>
        i.recipientType === recipientType &&
        i.recipient === recipient &&
        i.status === 'PENDING'
          ? { ...i, status: 'EXPIRED' as const, respondedAt: created }
          : i,
      ),
      invitation,
    ];
    const token = randomBytes(32).toString('base64url');
    this.issuedInvitationTokens.push(token);
    if (failure) {
      return problem(route, failure.status, failure.errorCode);
    }
    const answer: CreatedInvitation = {
      invitation,
      token,
      delivery: 'NOT_SENT',
    };
    return route.fulfill({
      status: 201,
      headers: { 'cache-control': 'no-store' },
      json: answer,
    });
  }

  /** Like RevokeInvitationHandler (see the class comment). */
  private revokeInvitation(
    route: Route,
    organizationId: string,
    invitationId: string,
  ) {
    const found = this.memberOf(route, organizationId);
    if (!found.organization) {
      return found.refusal;
    }
    const organization = found.organization;
    if (
      !organization.membership.permissions.includes(
        'ORGANIZATIONS.INVITATION.MANAGE',
      )
    ) {
      return problem(route, 403, 'Organization.Forbidden');
    }
    if (organization.status !== 'ACTIVE') {
      return problem(route, 422, 'Organization.NotActive');
    }
    const all = this.invitationsByOrganization[organizationId] ?? [];
    const target = all.find(
      (i) => i.id.toLowerCase() === invitationId.toLowerCase(),
    );
    if (!target) {
      return problem(route, 404, 'Invitation.NotFound');
    }
    const now = Date.now();
    const status = statusAt(target, now);
    if (status !== 'PENDING') {
      return problem(route, 422, NOT_PENDING[status]);
    }
    const actorRank = rankOf(organization.membership.roles);
    // Roles the organization no longer has are left out (OfType<string>).
    if (
      !target.roles
        .filter((code) => code in RANKS)
        .every((code) => code !== 'OWNER' && actorRank > RANKS[code])
    ) {
      return problem(route, 403, 'OrganizationRole.NotGrantable');
    }
    const failure = this.invitationRevokeFailures.shift();
    if (failure && !failure.applied) {
      return problem(route, failure.status, failure.errorCode);
    }
    const revoked: OrganizationInvitation = {
      ...target,
      status: 'REVOKED',
      revokedByUserId: found.owner,
      respondedAt: new Date(now).toISOString(),
    };
    this.invitationsByOrganization[organizationId] = all.map((i) =>
      i === target ? revoked : i,
    );
    if (failure) {
      return problem(route, failure.status, failure.errorCode);
    }
    return route.fulfill({ json: revoked });
  }

  /** Like MemberRolesHandler (see the class comment). */
  private changeMemberRole(
    route: Route,
    organizationId: string,
    memberId: string,
    roleCode: string,
    assign: boolean,
  ) {
    const owner = this.ownerOf(route.request().headers()['authorization']);
    if (!owner) {
      return route.fulfill({ status: 401 });
    }
    const organization = this.organizationsOf(owner).find(
      (o) => o.id === organizationId,
    );
    if (!organization) {
      return problem(route, 404, 'Organization.NotFound');
    }
    if (
      !organization.membership.permissions.includes('ORGANIZATIONS.ROLE.ASSIGN')
    ) {
      return problem(route, 403, 'Organization.Forbidden');
    }
    if (organization.status !== 'ACTIVE') {
      return problem(route, 422, 'Organization.NotActive');
    }
    const code = roleCode.trim().toUpperCase();
    if (!(code in RANKS)) {
      return problem(route, 400, 'OrganizationRole.Unknown');
    }
    const members = this.membersByOrganization[organizationId] ?? [];
    const target = members.find(
      (m) =>
        m.id.toLowerCase() === memberId.toLowerCase() && m.status !== 'REMOVED',
    );
    if (!target) {
      return problem(route, 404, 'OrganizationMember.NotFound');
    }
    if (
      target.id.toLowerCase() === organization.membership.memberId.toLowerCase()
    ) {
      return problem(route, 422, 'OrganizationMember.CannotManageSelf');
    }
    const actorRank = rankOf(organization.membership.roles);
    if (actorRank <= rankOf(target.roles)) {
      return problem(route, 403, 'OrganizationMember.NotManageable');
    }
    if (code === 'OWNER' || actorRank <= RANKS[code]) {
      return problem(route, 403, 'OrganizationRole.NotGrantable');
    }
    const held = target.roles.includes(code);
    if (!assign && held && target.roles.length === 1) {
      return problem(route, 422, 'OrganizationMember.RoleRequired');
    }
    // Passed every check: an injected answer applies only now.
    const failure = this.roleChangeFailures.shift();
    if (failure && !failure.applied) {
      return problem(route, failure.status, failure.errorCode);
    }
    let result = target;
    if (assign !== held) {
      // A change (not a no-op): the member's `updatedAt` moves.
      result = {
        ...target,
        roles: byRank(
          assign
            ? [...target.roles, code]
            : target.roles.filter((role) => role !== code),
        ),
        updatedAt: new Date().toISOString(),
      };
      this.membersByOrganization[organizationId] = members.map((m) =>
        m === target ? result : m,
      );
    }
    if (failure) {
      return problem(route, failure.status, failure.errorCode);
    }
    return route.fulfill({ json: { ...result, roles: byRank(result.roles) } });
  }

  /** Like VehicleTypesController.List (see the class comment). */
  private vehicleTypes(route: Route) {
    this.masterDataRequests++;
    if (!this.ownerOf(route.request().headers()['authorization'])) {
      return route.fulfill({ status: 401 });
    }
    const failure = this.masterDataFailures.shift();
    if (failure) {
      return problem(route, failure);
    }
    return route.fulfill({ json: this.vehicleMasterData });
  }

  /** Like VehicleQueriesHandler.GetAsync (see the class comment). */
  private getVehicle(route: Route, vehicleId: string) {
    this.vehicleDetailRequests.push(vehicleId);
    // The route's `{vehicleId:guid}` constraint: no match, a bare 404.
    if (!GUID.test(vehicleId)) {
      return route.fulfill({ status: 404 });
    }
    const owner = this.ownerOf(route.request().headers()['authorization']);
    if (!owner) {
      return route.fulfill({ status: 401 });
    }
    const id = vehicleId.toLowerCase();
    const summary = (this.vehiclesByUser[owner] ?? []).find(
      (v) => v.id.toLowerCase() === id,
    );
    if (this.unreadableVehicles[owner]?.some((v) => v.toLowerCase() === id)) {
      return problem(route, 403, 'Vehicle.Forbidden');
    }
    if (!summary) {
      return problem(route, 404, 'Vehicle.NotFound');
    }
    const failure = this.vehicleDetailFailures.shift();
    if (failure) {
      return problem(route, failure.status, failure.errorCode);
    }
    const { relation, ...rest } = summary;
    return route.fulfill({
      json: {
        ...(this.vehicleDetails[summary.id] ?? aVehicle(rest)),
        relation,
        permissions:
          this.vehiclePermissions[owner]?.[summary.id] ??
          (relation === 'MANAGER' ? FAKE_MANAGE_ALL : FAKE_READ_ONLY),
      },
    });
  }

  /** Like VehicleCommandsHandler.UpdateAsync (see the class comment). */
  private updateVehicle(route: Route, vehicleId: string) {
    const request = route.request();
    let parsed: unknown;
    try {
      parsed = request.postDataJSON();
    } catch {
      parsed = undefined;
    }
    this.vehicleUpdateBodies.push(parsed);
    // The route's `{vehicleId:guid}` constraint: no match, a bare 404.
    if (!GUID.test(vehicleId)) {
      return route.fulfill({ status: 404 });
    }
    const owner = this.ownerOf(request.headers()['authorization']);
    if (!owner) {
      return route.fulfill({ status: 401 });
    }
    // [ApiController] model validation runs before the handler.
    const isObject = (v: unknown): v is Record<string, unknown> =>
      !!v && typeof v === 'object' && !Array.isArray(v);
    if (!isObject(parsed)) {
      return modelErrors(route, ['request']);
    }
    const spec = isObject(parsed['specification'])
      ? parsed['specification']
      : null;
    const invalid: string[] = [];
    bindSpecification(spec, invalid);
    if (invalid.length || !spec) {
      return modelErrors(route, invalid);
    }
    // VehicleLoader.ForManagerChangeAsync
    const id = vehicleId.toLowerCase();
    const summary = (this.vehiclesByUser[owner] ?? []).find(
      (v) => v.id.toLowerCase() === id,
    );
    if (!summary) {
      return problem(route, 404, 'Vehicle.NotFound');
    }
    const permissionsOf = (relation: string) =>
      this.vehiclePermissions[owner]?.[summary.id] ??
      (relation === 'MANAGER' ? FAKE_MANAGE_ALL : FAKE_READ_ONLY);
    if (!permissionsOf(summary.relation).includes('VEHICLES.VEHICLE.MANAGE')) {
      return problem(route, 403, 'Vehicle.Forbidden');
    }
    if (this.inactiveManagerVehicles.some((v) => v.toLowerCase() === id)) {
      return problem(route, 422, 'Vehicle.PartyNotActive');
    }
    const { relation, ...rest } = summary;
    const vehicle = this.vehicleDetails[summary.id] ?? aVehicle(rest);
    const parsedSpecification = this.parseSpecification(spec, {
      vehicleType: vehicle.vehicleType,
      bodyType: vehicle.bodyType,
    });
    if ('errorCode' in parsedSpecification) {
      return problem(route, 400, parsedSpecification.errorCode);
    }
    // Vehicle.UpdateSpecification
    if (vehicle.status === 'DECOMMISSIONED') {
      return problem(route, 422, 'Vehicle.Decommissioned');
    }

    const failure = this.vehicleUpdateFailures.shift();
    if (failure && !failure.applied) {
      return problem(route, failure.status, failure.errorCode);
    }
    const now = new Date().toISOString();
    const updated: Vehicle = {
      ...vehicle,
      ...parsedSpecification.value,
      updatedAt: now,
    };
    this.vehicleDetails[summary.id] = updated;
    // Every user's list row of this vehicle.
    for (const rows of Object.values(this.vehiclesByUser)) {
      rows.forEach((row, index) => {
        if (row.id.toLowerCase() === id) {
          rows[index] = {
            ...row,
            vehicleType: updated.vehicleType,
            bodyType: updated.bodyType,
            updatedAt: now,
          };
        }
      });
    }
    if (failure) {
      return problem(route, failure.status, failure.errorCode);
    }
    return route.fulfill({
      json: { ...updated, relation, permissions: permissionsOf(relation) },
    });
  }

  /** Like VehicleCommandsHandler.ChangeStatusAsync (see the class comment). */
  private changeVehicleStatus(route: Route, vehicleId: string) {
    const request = route.request();
    let parsed: unknown;
    try {
      parsed = request.postDataJSON();
    } catch {
      parsed = undefined;
    }
    this.vehicleStatusBodies.push(parsed);
    // The route's `{vehicleId:guid}` constraint: no match, a bare 404.
    if (!GUID.test(vehicleId)) {
      return route.fulfill({ status: 404 });
    }
    const owner = this.ownerOf(request.headers()['authorization']);
    if (!owner) {
      return route.fulfill({ status: 401 });
    }
    // [ApiController] model validation: [Required, StringLength(40)] Status.
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return modelErrors(route, ['request']);
    }
    const raw = (parsed as Record<string, unknown>)['status'];
    if (raw !== undefined && raw !== null && typeof raw !== 'string') {
      return modelErrors(route, ['$.status']);
    }
    if (typeof raw !== 'string' || !raw.trim() || raw.length > 40) {
      return modelErrors(route, ['Status']);
    }
    // EnumCode.TryParse<VehicleStatus>, before the vehicle is loaded.
    const target = raw.trim().toUpperCase();
    if (!['ACTIVE', 'INACTIVE', 'DECOMMISSIONED'].includes(target)) {
      return problem(route, 400, 'Vehicle.StatusInvalid');
    }
    // VehicleLoader.ForManagerChangeAsync with the permission of the target.
    const id = vehicleId.toLowerCase();
    const summary = (this.vehiclesByUser[owner] ?? []).find(
      (v) => v.id.toLowerCase() === id,
    );
    if (!summary) {
      return problem(route, 404, 'Vehicle.NotFound');
    }
    const permissions =
      this.vehiclePermissions[owner]?.[summary.id] ??
      (summary.relation === 'MANAGER' ? FAKE_MANAGE_ALL : FAKE_READ_ONLY);
    const needed =
      target === 'DECOMMISSIONED'
        ? 'VEHICLES.OWNERSHIP.MANAGE'
        : 'VEHICLES.VEHICLE.MANAGE';
    if (!permissions.includes(needed)) {
      return problem(route, 403, 'Vehicle.Forbidden');
    }
    if (this.inactiveManagerVehicles.some((v) => v.toLowerCase() === id)) {
      return problem(route, 422, 'Vehicle.PartyNotActive');
    }
    // Vehicle.ChangeStatus
    const { relation, ...rest } = summary;
    const vehicle = this.vehicleDetails[summary.id] ?? aVehicle(rest);
    if (vehicle.status === 'DECOMMISSIONED') {
      return problem(route, 422, 'Vehicle.Decommissioned');
    }
    if (vehicle.status === target) {
      return problem(route, 422, 'Vehicle.StatusUnchanged');
    }

    const failure = this.vehicleStatusFailures.shift();
    if (failure && !failure.applied) {
      return problem(route, failure.status, failure.errorCode);
    }
    const now = new Date().toISOString();
    const changed: Vehicle = {
      ...vehicle,
      status: target as Vehicle['status'],
      updatedAt: now,
    };
    this.vehicleDetails[summary.id] = changed;
    for (const rows of Object.values(this.vehiclesByUser)) {
      rows.forEach((row, index) => {
        if (row.id.toLowerCase() === id) {
          rows[index] = { ...row, status: changed.status, updatedAt: now };
        }
      });
    }
    // Vehicle.Decommission cancels the pending claim.
    if (target === 'DECOMMISSIONED') {
      const records = this.ownershipsOf(summary.id);
      records.forEach((record, index) => {
        if (record.status === 'PENDING_VERIFICATION') {
          records[index] = { ...record, status: 'CANCELLED', updatedAt: now };
        }
      });
      if (changed.ownershipStatus === 'PENDING_VERIFICATION') {
        this.vehicleDetails[summary.id] = {
          ...changed,
          ownershipStatus: 'NOT_VERIFIED',
        };
      }
    }
    if (failure) {
      return problem(route, failure.status, failure.errorCode);
    }
    return route.fulfill({
      json: { ...this.vehicleDetails[summary.id], relation, permissions },
    });
  }

  /**
   * What a platform operator's verification does (no portal route; the
   * admin app): like Vehicle.VerifyOwnership, refused on a decommissioned
   * vehicle, for a record not on it or not pending; a pending TRANSFER ends
   * the verified ownership the day before it starts (ENDED, with its end
   * date), then the record becomes VERIFIED and the vehicle reads VERIFIED.
   * `Vehicle.ManagingParty` is the verified owner, so a verified transfer
   * moves the vehicle to the new owner: the users who managed it through
   * the previous owner lose their MANAGER relation (an OPERATOR relation
   * stays), and the new owner (the user, or the members of the organization
   * the fake knows) gets it. Test setup only: throws on what the API would
   * refuse.
   */
  verifyOwnership(vehicleId: string, ownershipId: string, byUserId: string) {
    const records = this.ownershipsOf(vehicleId);
    const index = records.findIndex((o) => o.id === ownershipId);
    const claim = records[index];
    if (this.vehicleDetails[vehicleId]?.status === 'DECOMMISSIONED') {
      throw new Error('Vehicle.Decommissioned');
    }
    if (!claim) {
      throw new Error('Ownership.NotFound');
    }
    if (claim.status !== 'PENDING_VERIFICATION') {
      throw new Error('Ownership.NotPending');
    }
    const now = new Date().toISOString();
    const verified = records.findIndex((o) => o.status === 'VERIFIED');
    if (verified >= 0) {
      if (claim.claimType !== 'TRANSFER') {
        throw new Error('Ownership.AlreadyVerified');
      }
      const lastDay = new Date(`${claim.ownershipStartDate}T00:00:00Z`);
      lastDay.setUTCDate(lastDay.getUTCDate() - 1);
      records[verified] = {
        ...records[verified],
        status: 'ENDED',
        ownershipEndDate: lastDay.toISOString().slice(0, 10),
        updatedAt: now,
      };
    } else if (claim.claimType === 'TRANSFER') {
      throw new Error('Ownership.NotVerified');
    }
    records[index] = {
      ...claim,
      status: 'VERIFIED',
      verifiedAt: now,
      verifiedByUserId: byUserId,
      updatedAt: now,
    };
    this.setOwnershipStatus(vehicleId, 'VERIFIED', now);
    if (verified >= 0) {
      this.moveManagement(vehicleId, records[index]);
    }
  }

  /** The vehicle's MANAGER relations follow its verified owner. */
  private moveManagement(vehicleId: string, owner: VehicleOwnership) {
    const id = vehicleId.toLowerCase();
    const managesThrough = (userId: string) =>
      owner.ownerType === 'USER'
        ? owner.ownerUserId === userId
        : (userId === this.user.id
            ? this.organizations
            : (this.organizationsByUser[userId] ?? [])
          ).some((o) => o.id === owner.ownerOrganizationId);
    const summary = Object.values(this.vehiclesByUser)
      .flat()
      .find((v) => v.id.toLowerCase() === id);
    const userIds = new Set([
      ...Object.keys(this.vehiclesByUser),
      ...Object.keys(this.organizationsByUser),
      this.user.id,
      ...(owner.ownerUserId ? [owner.ownerUserId] : []),
    ]);
    for (const userId of userIds) {
      const rows = (this.vehiclesByUser[userId] ?? []).filter(
        (v) =>
          v.id.toLowerCase() !== id ||
          v.relation !== 'MANAGER' ||
          managesThrough(userId),
      );
      if (
        summary &&
        managesThrough(userId) &&
        !rows.some((v) => v.id.toLowerCase() === id)
      ) {
        rows.push({ ...summary, relation: 'MANAGER' });
      }
      this.vehiclesByUser[userId] = rows;
    }
  }

  /**
   * What a platform operator's rejection does: like Vehicle.RejectOwnership,
   * refused on a decommissioned vehicle, for a record not on it or not
   * pending, or without a reason; the pending record becomes REJECTED with
   * the reason; any verified owner (and so the managing party) stays. Test
   * setup only.
   */
  rejectOwnership(
    vehicleId: string,
    ownershipId: string,
    byUserId: string,
    reason: string,
  ) {
    const records = this.ownershipsOf(vehicleId);
    const index = records.findIndex((o) => o.id === ownershipId);
    if (this.vehicleDetails[vehicleId]?.status === 'DECOMMISSIONED') {
      throw new Error('Vehicle.Decommissioned');
    }
    if (index < 0) {
      throw new Error('Ownership.NotFound');
    }
    if (records[index].status !== 'PENDING_VERIFICATION') {
      throw new Error('Ownership.NotPending');
    }
    // Reason.Require: required, at most RejectionReasonMaxLength (500).
    if (!reason.trim() || reason.trim().length > 500) {
      throw new Error('Ownership.RejectionReasonInvalid');
    }
    const now = new Date().toISOString();
    records[index] = {
      ...records[index],
      status: 'REJECTED',
      verifiedAt: now,
      verifiedByUserId: byUserId,
      rejectionReason: reason,
      updatedAt: now,
    };
    this.setOwnershipStatus(
      vehicleId,
      records.some((o) => o.status === 'VERIFIED')
        ? 'VERIFIED'
        : 'NOT_VERIFIED',
      now,
    );
  }

  private setOwnershipStatus(
    vehicleId: string,
    ownershipStatus: Vehicle['ownershipStatus'],
    now: string,
  ) {
    const detail = this.vehicleDetails[vehicleId];
    if (detail) {
      this.vehicleDetails[vehicleId] = {
        ...detail,
        ownershipStatus,
        updatedAt: now,
      };
    }
  }

  /**
   * The ownership records of a vehicle (the stored array, so changes stick);
   * made from its ownership status on first use (see the class comment).
   */
  private ownershipsOf(vehicleId: string): VehicleOwnership[] {
    const key = vehicleId.toLowerCase();
    const known = this.vehicleOwnerships[key];
    if (known) {
      return known;
    }
    const manager = Object.entries(this.vehiclesByUser).find(([, rows]) =>
      rows.some((v) => v.id.toLowerCase() === key && v.relation === 'MANAGER'),
    )?.[0];
    const summary = Object.values(this.vehiclesByUser)
      .flat()
      .find((v) => v.id.toLowerCase() === key);
    // The summary's own fields (its relation is the caller's, not the vehicle's).
    const base: Record<string, unknown> = summary
      ? { ...summary }
      : { id: vehicleId };
    delete base['relation'];
    const vehicle =
      this.vehicleDetails[summary?.id ?? vehicleId] ??
      aVehicle(base as Partial<Vehicle>);
    const status: VehicleOwnership['status'] =
      vehicle.ownershipStatus === 'VERIFIED'
        ? 'VERIFIED'
        : vehicle.ownershipStatus === 'PENDING_VERIFICATION'
          ? 'PENDING_VERIFICATION'
          : 'CANCELLED';
    const records: VehicleOwnership[] = [
      {
        id: `${vehicle.id.slice(0, 24)}${'b'.repeat(4)}${vehicle.id.slice(28)}`,
        vehicleId: vehicle.id,
        ownerType: 'USER',
        ownerUserId: manager ?? null,
        ownerOrganizationId: null,
        claimType: 'REGISTRATION',
        ownershipStartDate: vehicle.createdAt.slice(0, 10),
        ownershipEndDate: null,
        status,
        supportingDocumentId: null,
        requestedByUserId: manager ?? vehicle.id,
        verifiedAt: status === 'VERIFIED' ? vehicle.createdAt : null,
        verifiedByUserId: null,
        rejectionReason: null,
        createdAt: vehicle.createdAt,
        updatedAt: vehicle.updatedAt,
      },
    ];
    this.vehicleOwnerships[key] = records;
    return records;
  }

  /** The caller's relation and permissions on a vehicle, as `GET` lists them. */
  private vehicleAccessOf(owner: string, vehicleId: string) {
    const id = vehicleId.toLowerCase();
    const summary = (this.vehiclesByUser[owner] ?? []).find(
      (v) => v.id.toLowerCase() === id,
    );
    if (!summary) {
      return null;
    }
    const unreadable = this.unreadableVehicles[owner]?.some(
      (v) => v.toLowerCase() === id,
    );
    const permissions = unreadable
      ? []
      : (this.vehiclePermissions[owner]?.[summary.id] ??
        (summary.relation === 'MANAGER' ? FAKE_MANAGE_ALL : FAKE_READ_ONLY));
    return { summary, permissions };
  }

  /** Like OwnershipHandler.ListHistoryAsync (see the class comment). */
  private ownershipHistory(route: Route, vehicleId: string) {
    const request = route.request();
    const url = new URL(request.url());
    this.ownershipHistoryQueries.push(url.search);
    if (!GUID.test(vehicleId)) {
      return route.fulfill({ status: 404 });
    }
    const owner = this.ownerOf(request.headers()['authorization']);
    if (!owner) {
      return route.fulfill({ status: 401 });
    }
    const page = boundInt(url.searchParams.get('page'));
    const pageSize = boundInt(url.searchParams.get('pageSize'));
    if (page === 'invalid' || pageSize === 'invalid') {
      return modelInvalid(route);
    }
    if (
      !(page === null || (page >= 1 && page <= 100_000)) ||
      !(pageSize === null || (pageSize >= 1 && pageSize <= 100))
    ) {
      return problem(route, 400, 'Paging.Invalid');
    }
    const access = this.vehicleAccessOf(owner, vehicleId);
    if (!access) {
      return problem(route, 404, 'Vehicle.NotFound');
    }
    // RequireManagerRead: the managing party only, with VEHICLE.READ.
    if (
      access.summary.relation !== 'MANAGER' ||
      !access.permissions.includes('VEHICLES.VEHICLE.READ')
    ) {
      return problem(route, 403, 'Vehicle.Forbidden');
    }
    const failed = this.ownershipHistoryFailures.findIndex(
      (f) => f.pageSize === undefined || f.pageSize === pageSize,
    );
    if (failed >= 0) {
      const [failure] = this.ownershipHistoryFailures.splice(failed, 1);
      return problem(route, failure.status, failure.errorCode);
    }
    const size = pageSize ?? 20;
    const number = page ?? 1;
    const sorted = [...this.ownershipsOf(access.summary.id)].sort(
      (a, b) =>
        b.ownershipStartDate.localeCompare(a.ownershipStartDate) ||
        Date.parse(b.createdAt) - Date.parse(a.createdAt),
    );
    return route.fulfill({
      json: aPage(
        sorted.slice((number - 1) * size, number * size),
        number,
        size,
        sorted.length,
      ),
    });
  }

  /**
   * The context of a party lookup (LookupContextAuthorizer with a vehicle):
   * the caller may manage the vehicle's operating agreements. The answer to
   * send when not, else null.
   */
  private lookupContextDenied(route: Route, owner: string, vehicleId: string) {
    const access = this.vehicleAccessOf(owner, vehicleId);
    if (!access) {
      return problem(route, 404, 'Vehicle.NotFound');
    }
    if (
      access.summary.relation !== 'MANAGER' ||
      !access.permissions.includes('VEHICLES.AGREEMENT.MANAGE')
    ) {
      return problem(route, 403, 'Vehicle.Forbidden');
    }
    const id = access.summary.id.toLowerCase();
    if (this.inactiveManagerVehicles.some((v) => v.toLowerCase() === id)) {
      return problem(route, 422, 'Vehicle.PartyNotActive');
    }
    return null;
  }

  /** Like UserLookupController (see the class comment). */
  private lookupUser(route: Route) {
    const request = route.request();
    const url = new URL(request.url());
    this.userLookupQueries.push(url.search);
    const owner = this.ownerOf(request.headers()['authorization']);
    if (!owner) {
      return route.fulfill({ status: 401 });
    }
    const query = url.searchParams;
    const email = query.get('email');
    const phone = query.get('phoneNumber');
    const vehicleId = query.get('vehicleId');
    const organizationId = query.get('organizationId');
    // `Guid?` binding, then [StringLength], then IValidatableObject.
    const badIds = [
      ['vehicleId', vehicleId],
      ['organizationId', organizationId],
    ].filter(([, v]) => v !== null && v.trim() !== '' && !GUID.test(v.trim()));
    if (badIds.length) {
      return modelErrors(
        route,
        badIds.map(([key]) => key as string),
      );
    }
    const tooLong = [
      ...((email?.length ?? 0) > 254 ? ['Email'] : []),
      ...((phone?.length ?? 0) > 32 ? ['PhoneNumber'] : []),
    ];
    if (tooLong.length) {
      return modelErrors(route, tooLong);
    }
    const blank = (v: string | null) => !v || v.trim() === '';
    const hasVehicle = !blank(vehicleId);
    const hasOrganization = !blank(organizationId);
    const invalid = [
      ...(blank(email) === blank(phone) ? ['Email', 'PhoneNumber'] : []),
      ...(hasVehicle === hasOrganization
        ? ['VehicleId', 'OrganizationId']
        : []),
    ];
    if (invalid.length) {
      return modelErrors(route, invalid);
    }
    if (!hasVehicle) {
      // Driver affiliations are not modelled here.
      return route.fulfill({ status: 501 });
    }
    const denied = this.lookupContextDenied(
      route,
      owner,
      (vehicleId as string).trim(),
    );
    if (denied) {
      return denied;
    }
    // EmailAddress.TryCreate / PhoneNumber.TryCreate, written independently.
    let match: (user: FakeApi['lookupUsers'][number]) => boolean;
    if (!blank(email)) {
      const value = (email as string).trim();
      const at = value.lastIndexOf('@');
      const host = value.slice(at + 1);
      if (
        /\s/.test(value) ||
        at <= 0 ||
        value.indexOf('@') !== at ||
        !host.includes('.') ||
        host.startsWith('.') ||
        host.endsWith('.')
      ) {
        return problem(route, 400, 'User.LookupIdentifierInvalid');
      }
      const lower = value.toLowerCase();
      match = (user) => user.email?.toLowerCase() === lower;
    } else {
      let compact = (phone as string).replace(/[ .()-]/g, '');
      if (compact.startsWith('00')) {
        compact = '+' + compact.slice(2);
      }
      if (!/^\+[1-9][0-9]{7,14}$/.test(compact)) {
        return problem(route, 400, 'User.LookupIdentifierInvalid');
      }
      match = (user) => user.phoneNumber === compact;
    }
    const user = this.lookupUsers.find(
      (u) => u.status === 'ACTIVE' && match(u),
    );
    if (!user) {
      return problem(route, 404, 'User.NotFound');
    }
    const failure = this.userLookupFailures.shift();
    if (failure) {
      return problem(route, failure.status, failure.errorCode);
    }
    return route.fulfill({ json: { id: user.id, fullName: user.fullName } });
  }

  /** Like OrganizationDirectoryController (see the class comment). */
  private searchDirectory(route: Route) {
    const request = route.request();
    const url = new URL(request.url());
    this.directoryQueries.push(url.search);
    const owner = this.ownerOf(request.headers()['authorization']);
    if (!owner) {
      return route.fulfill({ status: 401 });
    }
    const query = url.searchParams;
    const vehicleId = query.get('vehicleId')?.trim() ?? '';
    const page = boundInt(query.get('page'));
    const pageSize = boundInt(query.get('pageSize'));
    const type = query.get('type');
    const invalid = [
      ...(!GUID.test(vehicleId) ? ['VehicleId'] : []),
      ...(page === 'invalid' ? ['page'] : []),
      ...(pageSize === 'invalid' ? ['pageSize'] : []),
      ...((type?.length ?? 0) > 40 ? ['Type'] : []),
    ];
    if (page === 'invalid' || pageSize === 'invalid' || invalid.length) {
      return modelErrors(route, invalid);
    }
    const denied = this.lookupContextDenied(route, owner, vehicleId);
    if (denied) {
      return denied;
    }
    const search = query.get('search')?.trim() ?? '';
    if (search.length < 2 || search.length > 100) {
      return problem(route, 400, 'OrganizationDirectory.SearchInvalid');
    }
    const typeCode = type?.trim().toUpperCase() ?? '';
    if (
      typeCode !== '' &&
      !(OrganizationTypes as readonly string[]).includes(typeCode)
    ) {
      return problem(route, 400, 'Organization.TypeInvalid');
    }
    if (
      !(page === null || (page >= 1 && page <= 100_000)) ||
      !(pageSize === null || (pageSize >= 1 && pageSize <= 20))
    ) {
      return problem(route, 400, 'Paging.Invalid');
    }
    const failure = this.directoryFailures.shift();
    if (failure) {
      return problem(route, failure.status, failure.errorCode);
    }
    const upper = search.toUpperCase();
    const found = this.directoryOrganizations
      .filter(
        (o) =>
          o.status === 'ACTIVE' &&
          (typeCode === '' || o.organizationType === typeCode) &&
          (o.organizationCode.toUpperCase().startsWith(upper) ||
            o.organizationName.toUpperCase().includes(upper)),
      )
      .sort(
        (a, b) =>
          a.organizationName.localeCompare(b.organizationName) ||
          a.id.localeCompare(b.id),
      )
      .map(({ id, organizationCode, organizationName, organizationType }) => ({
        id,
        organizationCode,
        organizationName,
        organizationType,
      }));
    const size = pageSize ?? 20;
    const number = page ?? 1;
    return route.fulfill({
      json: aPage(
        found.slice((number - 1) * size, number * size),
        number,
        size,
        found.length,
      ),
    });
  }

  /**
   * Whether the caller reads every agreement of the vehicle (the managing
   * party with AGREEMENT.READ) or only those it is a party to.
   */
  private agreementReader(owner: string, vehicleId: string) {
    const parties = this.agreementPartyIds(owner);
    const access = this.vehicleAccessOf(owner, vehicleId);
    if (!access) {
      // No relation: a party of one of its agreements still reads those.
      const key = this.agreementVehicleKey(vehicleId, parties);
      return key
        ? {
            vehicleId: key,
            mayRead: (a: VehicleAgreement) => parties.has(a.id),
            manager: false,
          }
        : null;
    }
    const manager =
      access.summary.relation === 'MANAGER' &&
      access.permissions.includes('VEHICLES.AGREEMENT.READ');
    return {
      vehicleId: access.summary.id,
      mayRead: (agreement: VehicleAgreement) =>
        manager || parties.has(agreement.id),
      manager,
    };
  }

  /** The agreements (by id) the user is a party to with AGREEMENT.READ. */
  private agreementPartyIds(owner: string): Set<string> {
    return new Set([
      ...(this.agreementParties[owner] ?? []),
      ...Object.keys(this.agreementPartyRoles[owner] ?? {}),
    ]);
  }

  /**
   * The `vehicleAgreements` key of the vehicle if one of its agreements is
   * in `agreements` (the caller is a party of it), else null.
   */
  private agreementVehicleKey(
    vehicleId: string,
    agreements: ReadonlySet<string>,
  ): string | null {
    const key = Object.keys(this.vehicleAgreements).find(
      (k) => k.toLowerCase() === vehicleId.toLowerCase(),
    );
    return key && this.vehicleAgreements[key].some((a) => agreements.has(a.id))
      ? key
      : null;
  }

  /** Like AgreementHandler.ListMineAsync (see the class comment). */
  private listMyAgreements(route: Route) {
    const request = route.request();
    const url = new URL(request.url());
    this.myAgreementQueries.push(url.search);
    const owner = this.ownerOf(request.headers()['authorization']);
    if (!owner) {
      return route.fulfill({ status: 401 });
    }
    const page = boundInt(url.searchParams.get('page'));
    const pageSize = boundInt(url.searchParams.get('pageSize'));
    if (page === 'invalid' || pageSize === 'invalid') {
      return modelInvalid(route);
    }
    if (
      !(page === null || (page >= 1 && page <= 100_000)) ||
      !(pageSize === null || (pageSize >= 1 && pageSize <= 100))
    ) {
      return problem(route, 400, 'Paging.Invalid');
    }
    const status = (url.searchParams.get('status')?.trim() ?? '').toUpperCase();
    const statuses = [
      'DRAFT',
      'PENDING_VERIFICATION',
      'ACTIVE',
      'EXPIRED',
      'TERMINATED',
      'REJECTED',
    ];
    if (status !== '' && !statuses.includes(status)) {
      return problem(route, 400, 'Agreement.StatusInvalid');
    }
    const role = (url.searchParams.get('role')?.trim() ?? '').toUpperCase();
    if (role !== '' && role !== 'OWNER' && role !== 'OPERATOR') {
      return problem(route, 400, 'Agreement.RoleInvalid');
    }
    const failure = this.myAgreementFailures.shift();
    if (failure) {
      return problem(route, failure.status, failure.errorCode);
    }
    const sides = this.agreementPartyRoles[owner] ?? {};
    const summaries = Object.values(this.vehiclesByUser).flat();
    const found = Object.entries(this.vehicleAgreements)
      .flatMap(([vehicleKey, agreements]) => {
        const vehicle =
          this.vehicleDetails[vehicleKey] ??
          summaries.find(
            (v) => v.id.toLowerCase() === vehicleKey.toLowerCase(),
          );
        return agreements.map((a) => ({
          ...a,
          vehicleCode: vehicle?.vehicleCode ?? null,
          licensePlate: vehicle?.licensePlate ?? null,
        }));
      })
      .filter((a) => {
        const on = sides[a.id] ?? [];
        return role === ''
          ? on.length > 0
          : on.includes(role as 'OWNER' | 'OPERATOR');
      })
      .filter((a) => status === '' || a.status === status)
      .sort(
        (a, b) =>
          Date.parse(b.createdAt) - Date.parse(a.createdAt) ||
          a.id.localeCompare(b.id),
      );
    const size = pageSize ?? 20;
    const number = page ?? 1;
    return route.fulfill({
      json: aPage(
        found.slice((number - 1) * size, number * size),
        number,
        size,
        found.length,
      ),
    });
  }

  /** Like AgreementHandler.ListForVehicleAsync (see the class comment). */
  private listAgreements(route: Route, vehicleId: string) {
    const request = route.request();
    const url = new URL(request.url());
    this.agreementListQueries.push(url.search);
    if (!GUID.test(vehicleId)) {
      return route.fulfill({ status: 404 });
    }
    const owner = this.ownerOf(request.headers()['authorization']);
    if (!owner) {
      return route.fulfill({ status: 401 });
    }
    const page = boundInt(url.searchParams.get('page'));
    const pageSize = boundInt(url.searchParams.get('pageSize'));
    if (page === 'invalid' || pageSize === 'invalid') {
      return modelInvalid(route);
    }
    if (
      !(page === null || (page >= 1 && page <= 100_000)) ||
      !(pageSize === null || (pageSize >= 1 && pageSize <= 100))
    ) {
      return problem(route, 400, 'Paging.Invalid');
    }
    const rawStatus = url.searchParams.get('status')?.trim() ?? '';
    const status = rawStatus.toUpperCase();
    const statuses = [
      'DRAFT',
      'PENDING_VERIFICATION',
      'ACTIVE',
      'EXPIRED',
      'TERMINATED',
      'REJECTED',
    ];
    if (status !== '' && !statuses.includes(status)) {
      return problem(route, 400, 'Agreement.StatusInvalid');
    }
    const reader = this.agreementReader(owner, vehicleId);
    if (!reader) {
      return problem(route, 404, 'Vehicle.NotFound');
    }
    const visible = (this.vehicleAgreements[reader.vehicleId] ?? []).filter(
      reader.mayRead,
    );
    if (!reader.manager && visible.length === 0) {
      return problem(route, 403, 'Vehicle.Forbidden');
    }
    const failure = this.agreementListFailures.shift();
    if (failure) {
      return problem(route, failure.status, failure.errorCode);
    }
    const size = pageSize ?? 20;
    const number = page ?? 1;
    const sorted = visible
      .filter((a) => status === '' || a.status === status)
      .sort(
        (a, b) =>
          b.startDate.localeCompare(a.startDate) ||
          Date.parse(b.createdAt) - Date.parse(a.createdAt),
      );
    return route.fulfill({
      json: aPage(
        sorted.slice((number - 1) * size, number * size),
        number,
        size,
        sorted.length,
      ),
    });
  }

  /** The VERIFIED ownership record of a vehicle, if any. */
  private verifiedOwnerOf(vehicleId: string) {
    const verified = this.ownershipsOf(vehicleId).find(
      (o) => o.status === 'VERIFIED',
    );
    if (!verified) {
      return null;
    }
    const id =
      verified.ownerType === 'USER'
        ? verified.ownerUserId
        : verified.ownerOrganizationId;
    return id
      ? {
          type: verified.ownerType,
          id: id.toLowerCase(),
          startDate: verified.ownershipStartDate,
        }
      : null;
  }

  /** PartyDirectory.ExistsAndActiveAsync, over every party the fake knows. */
  private partyExistsAndActive(party: { type: string; id: string }) {
    const users = [
      this.user.id,
      ...Object.values(this.accounts).map((a) => a.id),
      ...this.lookupUsers.filter((u) => u.status === 'ACTIVE').map((u) => u.id),
      ...this.activeTransferUsers,
    ];
    const organizations = [
      ...this.organizations,
      ...Object.values(this.organizationsByUser).flat(),
      ...this.directoryOrganizations,
    ]
      .filter((o) => o.status === 'ACTIVE')
      .map((o) => o.id)
      .concat(this.activeTransferOrganizations);
    return (party.type === 'USER' ? users : organizations).some(
      (known) => known.toLowerCase() === party.id.toLowerCase(),
    );
  }

  /** Like AgreementHandler.CreateAsync (see the class comment). */
  private createAgreement(route: Route, vehicleId: string) {
    const request = route.request();
    if (!GUID.test(vehicleId)) {
      return route.fulfill({ status: 404 });
    }
    const owner = this.ownerOf(request.headers()['authorization']);
    if (!owner) {
      return route.fulfill({ status: 401 });
    }
    const body = request.postDataJSON() as Record<string, unknown> | null;
    if (!body || typeof body !== 'object') {
      return modelErrors(route, ['request']);
    }
    const text = (key: string) =>
      typeof body[key] === 'string' ? (body[key] as string) : null;
    const invalid: string[] = [];
    const guidOrNull = (key: string) => {
      const value = body[key];
      if (
        value !== undefined &&
        value !== null &&
        !(typeof value === 'string' && GUID.test(value))
      ) {
        invalid.push(`$.${key}`);
      }
    };
    const dateOrNull = (key: string) => {
      const value = body[key];
      if (
        value !== undefined &&
        value !== null &&
        !(typeof value === 'string' && isIsoDate(value))
      ) {
        invalid.push(`$.${key}`);
      }
    };
    guidOrNull('operatorUserId');
    guidOrNull('operatorOrganizationId');
    guidOrNull('agreementDocumentId');
    dateOrNull('startDate');
    dateOrNull('endDate');
    if (invalid.length) {
      return modelErrors(route, invalid);
    }
    const type = text('agreementType');
    const operatorType = text('operatorType');
    const missing = [
      ...(!type || !type.trim() || type.length > 40 ? ['AgreementType'] : []),
      ...((operatorType?.length ?? 0) > 40 ? ['OperatorType'] : []),
      ...(typeof body['startDate'] !== 'string' ? ['StartDate'] : []),
    ];
    if (missing.length) {
      return modelErrors(route, missing);
    }
    const agreementType = (type as string).trim().toUpperCase();
    if (
      !['OWNER_OPERATED', 'LEASE', 'AFFILIATION', 'SERVICE_CONTRACT'].includes(
        agreementType,
      )
    ) {
      return problem(route, 400, 'Agreement.TypeInvalid');
    }
    const denied = this.lookupContextDenied(route, owner, vehicleId);
    if (denied) {
      return denied;
    }
    const summaryId = (
      this.vehicleAccessOf(owner, vehicleId) ?? {
        summary: { id: vehicleId },
      }
    ).summary.id;
    const verified = this.verifiedOwnerOf(summaryId);
    const userId = body['operatorUserId'] as string | null | undefined;
    const organizationId = body['operatorOrganizationId'] as
      string | null | undefined;
    let operator: { type: 'USER' | 'ORGANIZATION'; id: string };
    if (
      agreementType === 'OWNER_OPERATED' &&
      (operatorType ?? null) === null &&
      (userId ?? null) === null &&
      (organizationId ?? null) === null
    ) {
      const managing =
        this.agreementManagingParties[summaryId] ??
        (verified ? { type: verified.type, id: verified.id } : null) ??
        ({ type: 'USER', id: owner } as const);
      operator = { type: managing.type, id: managing.id.toLowerCase() };
    } else {
      const partyType = operatorType?.trim().toUpperCase() ?? '';
      const EMPTY = '00000000-0000-0000-0000-000000000000';
      if (
        partyType === 'USER' &&
        userId &&
        userId !== EMPTY &&
        (organizationId ?? null) === null
      ) {
        operator = { type: 'USER', id: userId.toLowerCase() };
      } else if (
        partyType === 'ORGANIZATION' &&
        organizationId &&
        organizationId !== EMPTY &&
        (userId ?? null) === null
      ) {
        operator = { type: 'ORGANIZATION', id: organizationId.toLowerCase() };
      } else {
        return problem(route, 400, 'Party.TypeInvalid');
      }
      if (!this.partyExistsAndActive(operator)) {
        return problem(route, 400, 'Party.NotFound');
      }
    }
    // VehicleInput.CheckDocumentAsync: the fake keeps no documents.
    if (body['agreementDocumentId']) {
      return problem(route, 400, 'Document.NotUsable');
    }
    // Vehicle.CreateOperatingAgreement, in its order.
    const vehicle = this.vehicleDetails[summaryId];
    if (vehicle?.status === 'DECOMMISSIONED') {
      return problem(route, 422, 'Vehicle.Decommissioned');
    }
    if (!verified) {
      return problem(route, 422, 'Agreement.OwnershipNotVerified');
    }
    const isOwner =
      operator.type === verified.type && operator.id === verified.id;
    if (agreementType === 'OWNER_OPERATED' ? !isOwner : isOwner) {
      return problem(route, 422, 'Agreement.OperatorInvalid');
    }
    const startDate = body['startDate'] as string;
    const endDate = (body['endDate'] as string | null | undefined) ?? null;
    if (endDate !== null && endDate < startDate) {
      return problem(route, 422, 'Agreement.DatesInvalid');
    }
    if (startDate < verified.startDate) {
      return problem(route, 422, 'Agreement.StartsBeforeOwnership');
    }
    const failure = this.agreementCreateFailures.shift();
    const now = new Date().toISOString();
    const hex = randomBytes(16).toString('hex');
    const created: VehicleAgreement = {
      id: `019${hex.slice(0, 5)}-${hex.slice(5, 9)}-7${hex.slice(9, 12)}-8${hex.slice(12, 15)}-${hex.slice(15, 27)}`,
      vehicleId: summaryId,
      ownerType: verified.type,
      ownerUserId: verified.type === 'USER' ? verified.id : null,
      ownerOrganizationId:
        verified.type === 'ORGANIZATION' ? verified.id : null,
      operatorType: operator.type,
      operatorUserId: operator.type === 'USER' ? operator.id : null,
      operatorOrganizationId:
        operator.type === 'ORGANIZATION' ? operator.id : null,
      agreementType: agreementType as VehicleAgreement['agreementType'],
      exclusiveRights: agreementType !== 'SERVICE_CONTRACT',
      startDate,
      endDate,
      status: 'DRAFT',
      agreementDocumentId: null,
      submittedAt: null,
      verifiedAt: null,
      verifiedByUserId: null,
      rejectionReason: null,
      terminatedAt: null,
      terminationReason: null,
      createdAt: now,
      updatedAt: now,
      vehicleCode: null,
      licensePlate: null,
      canTerminate: true,
    };
    if (failure && !failure.applied) {
      return problem(route, failure.status, failure.errorCode);
    }
    (this.vehicleAgreements[summaryId] ??= []).push(created);
    if (failure) {
      return problem(route, failure.status, failure.errorCode);
    }
    return route.fulfill({ status: 201, json: created });
  }

  /** Like AgreementHandler.SubmitAsync (see the class comment). */
  private submitAgreement(
    route: Route,
    vehicleId: string,
    agreementId: string,
  ) {
    const request = route.request();
    if (!GUID.test(vehicleId) || !GUID.test(agreementId)) {
      return route.fulfill({ status: 404 });
    }
    const owner = this.ownerOf(request.headers()['authorization']);
    if (!owner) {
      return route.fulfill({ status: 401 });
    }
    const denied = this.lookupContextDenied(route, owner, vehicleId);
    if (denied) {
      return denied;
    }
    const summaryId = (
      this.vehicleAccessOf(owner, vehicleId) ?? {
        summary: { id: vehicleId },
      }
    ).summary.id;
    const agreements = this.vehicleAgreements[summaryId] ?? [];
    const index = agreements.findIndex(
      (a) => a.id.toLowerCase() === agreementId.toLowerCase(),
    );
    if (index < 0) {
      return problem(route, 404, 'Agreement.NotFound');
    }
    const agreement = agreements[index];
    // Vehicle.SubmitOperatingAgreement, in its order.
    if (this.vehicleDetails[summaryId]?.status === 'DECOMMISSIONED') {
      return problem(route, 422, 'Vehicle.Decommissioned');
    }
    const verified = this.verifiedOwnerOf(summaryId);
    const grantedBy =
      agreement.ownerType === 'USER'
        ? agreement.ownerUserId
        : agreement.ownerOrganizationId;
    if (
      !verified ||
      verified.type !== agreement.ownerType ||
      verified.id !== grantedBy?.toLowerCase()
    ) {
      return problem(route, 422, 'Agreement.OwnerChanged');
    }
    const today = new Date().toISOString().slice(0, 10);
    if (agreement.endDate !== null && agreement.endDate < today) {
      return problem(route, 422, 'Agreement.AlreadyEnded');
    }
    const max = '9999-12-31';
    const conflict = agreements.some(
      (other) =>
        other.id !== agreement.id &&
        other.status === 'ACTIVE' &&
        agreement.startDate <= (other.endDate ?? max) &&
        other.startDate <= (agreement.endDate ?? max) &&
        !(
          other.agreementType === 'SERVICE_CONTRACT' &&
          agreement.agreementType === 'SERVICE_CONTRACT'
        ),
    );
    if (conflict) {
      return problem(route, 422, 'Agreement.Conflict');
    }
    if (agreement.status !== 'DRAFT') {
      return problem(route, 422, 'Agreement.NotDraft');
    }
    const failure = this.agreementSubmitFailures.shift();
    if (failure && !failure.applied) {
      return problem(route, failure.status, failure.errorCode);
    }
    const now = new Date().toISOString();
    const submitted: VehicleAgreement = {
      ...agreement,
      status: 'PENDING_VERIFICATION',
      submittedAt: now,
      updatedAt: now,
    };
    agreements[index] = submitted;
    if (failure) {
      return problem(route, failure.status, failure.errorCode);
    }
    return route.fulfill({ json: submitted });
  }

  /** Like AgreementHandler.TerminateAsync (see the class comment). */
  private terminateAgreement(
    route: Route,
    vehicleId: string,
    agreementId: string,
  ) {
    const request = route.request();
    if (!GUID.test(vehicleId) || !GUID.test(agreementId)) {
      return route.fulfill({ status: 404 });
    }
    const owner = this.ownerOf(request.headers()['authorization']);
    if (!owner) {
      return route.fulfill({ status: 401 });
    }
    // Model binding of ReasonRequest([StringLength(500)] string? Reason).
    const raw = request.postData();
    let body: unknown;
    try {
      body = raw ? JSON.parse(raw) : undefined;
    } catch {
      body = undefined;
    }
    if (typeof body !== 'object' || body === null || Array.isArray(body)) {
      return modelInvalid(route);
    }
    const reason = (body as { reason?: unknown }).reason ?? null;
    if (reason !== null && typeof reason !== 'string') {
      return modelErrors(route, ['$.reason']);
    }
    if (reason !== null && reason.length > 500) {
      return modelErrors(route, ['Reason']);
    }
    const access = this.vehicleAccessOf(owner, vehicleId);
    // Without a relation, a party of one of its agreements still gets on.
    const vehicleKey =
      access?.summary.id ??
      this.agreementVehicleKey(
        vehicleId,
        new Set([
          ...this.agreementPartyIds(owner),
          ...(this.agreementTerminators[owner] ?? []),
        ]),
      );
    if (!vehicleKey) {
      return problem(route, 404, 'Vehicle.NotFound');
    }
    const agreements = this.vehicleAgreements[vehicleKey] ?? [];
    const index = agreements.findIndex(
      (a) => a.id.toLowerCase() === agreementId.toLowerCase(),
    );
    if (index < 0) {
      return problem(route, 404, 'Agreement.NotFound');
    }
    const agreement = agreements[index];
    // AgreementTermination.GrantFor: the managing party first.
    const manager =
      !!access &&
      access.summary.relation === 'MANAGER' &&
      access.permissions.includes('VEHICLES.AGREEMENT.MANAGE');
    const party = (this.agreementTerminators[owner] ?? []).includes(
      agreement.id,
    );
    if (!manager && !party) {
      return problem(route, 403, 'Vehicle.Forbidden');
    }
    if (
      manager &&
      this.inactiveManagerVehicles.some(
        (v) => v.toLowerCase() === vehicleKey.toLowerCase(),
      )
    ) {
      return problem(route, 422, 'Vehicle.PartyNotActive');
    }
    // Vehicle.TerminateOperatingAgreement, in its order.
    if (this.vehicleDetails[vehicleKey]?.status === 'DECOMMISSIONED') {
      return problem(route, 422, 'Vehicle.Decommissioned');
    }
    const today = new Date().toISOString().slice(0, 10);
    const lapsed =
      agreement.status === 'ACTIVE' &&
      agreement.endDate !== null &&
      agreement.endDate < today;
    if (
      lapsed ||
      !['DRAFT', 'PENDING_VERIFICATION', 'ACTIVE'].includes(agreement.status)
    ) {
      return problem(route, 422, 'Agreement.NotTerminable');
    }
    const collapsed = reason?.trim().replace(/\s+/g, ' ') || null;
    // eslint-disable-next-line no-control-regex
    if (collapsed !== null && /[\u0000-\u001f\u007f-\u009f]/.test(collapsed)) {
      return problem(route, 422, 'Agreement.ReasonInvalid');
    }
    const failure = this.agreementTerminateFailures.shift();
    if (failure && !failure.applied) {
      return problem(route, failure.status, failure.errorCode);
    }
    const now = new Date().toISOString();
    const ended: VehicleAgreement = {
      ...agreement,
      status: 'TERMINATED',
      terminatedAt: now,
      terminationReason: collapsed,
      updatedAt: now,
      canTerminate: false,
    };
    agreements[index] = ended;
    if (failure) {
      return problem(route, failure.status, failure.errorCode);
    }
    return route.fulfill({ json: ended });
  }

  /** Like AgreementHandler.GetAsync (see the class comment). */
  private getAgreement(route: Route, vehicleId: string, agreementId: string) {
    const request = route.request();
    if (!GUID.test(vehicleId) || !GUID.test(agreementId)) {
      return route.fulfill({ status: 404 });
    }
    const owner = this.ownerOf(request.headers()['authorization']);
    if (!owner) {
      return route.fulfill({ status: 401 });
    }
    const reader = this.agreementReader(owner, vehicleId);
    if (!reader) {
      return problem(route, 404, 'Vehicle.NotFound');
    }
    const agreement = (this.vehicleAgreements[reader.vehicleId] ?? []).find(
      (a) => a.id.toLowerCase() === agreementId.toLowerCase(),
    );
    if (!agreement) {
      return problem(route, 404, 'Agreement.NotFound');
    }
    if (!reader.mayRead(agreement)) {
      return problem(route, 403, 'Vehicle.Forbidden');
    }
    const failure = this.agreementDetailFailures.shift();
    if (failure) {
      return problem(route, failure.status, failure.errorCode);
    }
    return route.fulfill({ json: agreement });
  }

  /** Like OwnershipHandler.ClaimAsync (see the class comment). */
  private claimOwnership(route: Route, vehicleId: string) {
    const request = route.request();
    let parsed: unknown;
    try {
      parsed = request.postDataJSON();
    } catch {
      parsed = undefined;
    }
    this.ownershipClaimBodies.push(parsed);
    if (!GUID.test(vehicleId)) {
      return route.fulfill({ status: 404 });
    }
    const owner = this.ownerOf(request.headers()['authorization']);
    if (!owner) {
      return route.fulfill({ status: 401 });
    }
    // [ApiController] model validation of ClaimOwnershipRequest.
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return modelErrors(route, ['request']);
    }
    const body = parsed as Record<string, unknown>;
    const invalid: string[] = [];
    const date = body['ownershipStartDate'];
    if (date === undefined || date === null) {
      invalid.push('OwnershipStartDate');
    } else if (typeof date !== 'string' || !isIsoDate(date)) {
      invalid.push('$.ownershipStartDate');
    }
    const documentId = body['supportingDocumentId'];
    if (
      !(documentId === undefined || documentId === null) &&
      !(typeof documentId === 'string' && GUID.test(documentId))
    ) {
      invalid.push('$.supportingDocumentId');
    }
    if (invalid.length) {
      return modelErrors(route, invalid);
    }
    const startDate = date as string;

    // VehicleLoader.ForManagerChangeAsync(OWNERSHIP.MANAGE).
    const access = this.vehicleAccessOf(owner, vehicleId);
    if (!access) {
      return problem(route, 404, 'Vehicle.NotFound');
    }
    const { summary, permissions } = access;
    if (
      summary.relation !== 'MANAGER' ||
      !permissions.includes('VEHICLES.OWNERSHIP.MANAGE')
    ) {
      return problem(route, 403, 'Vehicle.Forbidden');
    }
    const id = summary.id.toLowerCase();
    if (this.inactiveManagerVehicles.some((v) => v.toLowerCase() === id)) {
      return problem(route, 422, 'Vehicle.PartyNotActive');
    }
    // VehicleInput.CheckDocumentAsync: the fake keeps no documents.
    if (typeof documentId === 'string') {
      return problem(route, 400, 'Document.NotUsable');
    }
    // Vehicle.ClaimOwnership, in its order.
    const vehicle = this.vehicleDetails[summary.id] ?? aVehicle(summary);
    if (vehicle.status === 'DECOMMISSIONED') {
      return problem(route, 422, 'Vehicle.Decommissioned');
    }
    const records = this.ownershipsOf(summary.id);
    if (records.some((o) => o.status === 'VERIFIED')) {
      return problem(route, 422, 'Ownership.AlreadyVerified');
    }
    if (records.some((o) => o.status === 'PENDING_VERIFICATION')) {
      return problem(route, 422, 'Ownership.ClaimPending');
    }
    if (startDate > new Date().toISOString().slice(0, 10)) {
      return problem(route, 422, 'Ownership.StartInFuture');
    }

    const failure = this.ownershipClaimFailures.shift();
    if (failure && !failure.applied) {
      return problem(route, failure.status, failure.errorCode);
    }
    // The managing party: the registering party until ownership is verified.
    const newest = [...records].sort(
      (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt),
    )[0];
    const now = new Date().toISOString();
    const claim: VehicleOwnership = {
      id: `${vehicle.id.slice(0, 24)}${String(records.length + 1).padStart(12, 'c')}`,
      vehicleId: vehicle.id,
      ownerType: newest?.ownerType ?? 'USER',
      ownerUserId: newest ? newest.ownerUserId : owner,
      ownerOrganizationId: newest?.ownerOrganizationId ?? null,
      claimType: 'REGISTRATION',
      ownershipStartDate: startDate,
      ownershipEndDate: null,
      status: 'PENDING_VERIFICATION',
      supportingDocumentId: null,
      requestedByUserId: owner,
      verifiedAt: null,
      verifiedByUserId: null,
      rejectionReason: null,
      createdAt: now,
      updatedAt: now,
    };
    records.push(claim);
    this.vehicleDetails[summary.id] = {
      ...vehicle,
      ownershipStatus: 'PENDING_VERIFICATION',
      updatedAt: now,
    };
    if (failure) {
      return problem(route, failure.status, failure.errorCode);
    }
    return route.fulfill({ status: 201, json: claim });
  }

  /** Like OwnershipHandler.TransferAsync (see the class comment). */
  private transferOwnership(route: Route, vehicleId: string) {
    const request = route.request();
    let parsed: unknown;
    try {
      parsed = request.postDataJSON();
    } catch {
      parsed = undefined;
    }
    this.ownershipTransferBodies.push(parsed);
    if (!GUID.test(vehicleId)) {
      return route.fulfill({ status: 404 });
    }
    const caller = this.ownerOf(request.headers()['authorization']);
    if (!caller) {
      return route.fulfill({ status: 401 });
    }
    // [ApiController] model validation of TransferOwnershipRequest.
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return modelErrors(route, ['request']);
    }
    const body = parsed as Record<string, unknown>;
    const invalid: string[] = [];
    const type = body['newOwnerType'];
    if (type === undefined || type === null || type === '') {
      invalid.push('NewOwnerType');
    } else if (typeof type !== 'string') {
      invalid.push('$.newOwnerType');
    } else if (type.length > 40) {
      invalid.push('NewOwnerType');
    }
    const guidOrNull = (key: string) => {
      const value = body[key];
      if (
        !(value === undefined || value === null) &&
        !(typeof value === 'string' && GUID.test(value))
      ) {
        invalid.push(`$.${key}`);
      }
      return typeof value === 'string' ? value : null;
    };
    const userId = guidOrNull('newOwnerUserId');
    const organizationId = guidOrNull('newOwnerOrganizationId');
    const date = body['transferDate'];
    if (date === undefined || date === null) {
      invalid.push('TransferDate');
    } else if (typeof date !== 'string' || !isIsoDate(date)) {
      invalid.push('$.transferDate');
    }
    const documentId = guidOrNull('supportingDocumentId');
    if (invalid.length) {
      return modelErrors(route, invalid);
    }
    const transferDate = date as string;

    // VehicleInput.ParseParty, before the vehicle is read.
    const empty = '00000000-0000-0000-0000-000000000000';
    const ownerType = String(type).trim().toUpperCase(); // EnumCode.TryParse
    const newOwner =
      ownerType === 'USER' && userId && userId !== empty && !organizationId
        ? { type: 'USER' as const, id: userId.toLowerCase() }
        : ownerType === 'ORGANIZATION' &&
            organizationId &&
            organizationId !== empty &&
            !userId
          ? { type: 'ORGANIZATION' as const, id: organizationId.toLowerCase() }
          : null;
    if (!newOwner) {
      return problem(route, 400, 'Party.TypeInvalid');
    }

    // VehicleLoader.ForManagerChangeAsync(OWNERSHIP.MANAGE).
    const access = this.vehicleAccessOf(caller, vehicleId);
    if (!access) {
      return problem(route, 404, 'Vehicle.NotFound');
    }
    const { summary, permissions } = access;
    if (
      summary.relation !== 'MANAGER' ||
      !permissions.includes('VEHICLES.OWNERSHIP.MANAGE')
    ) {
      return problem(route, 403, 'Vehicle.Forbidden');
    }
    const id = summary.id.toLowerCase();
    if (this.inactiveManagerVehicles.some((v) => v.toLowerCase() === id)) {
      return problem(route, 422, 'Vehicle.PartyNotActive');
    }
    // PartyDirectory.ExistsAndActiveAsync.
    const users = [
      this.user.id,
      ...Object.values(this.accounts).map((a) => a.id),
      ...this.activeTransferUsers,
    ];
    const organizations = [
      ...this.organizations,
      ...Object.values(this.organizationsByUser).flat(),
    ]
      .filter((o) => o.status === 'ACTIVE')
      .map((o) => o.id)
      .concat(this.activeTransferOrganizations);
    if (
      !(newOwner.type === 'USER' ? users : organizations).some(
        (known) => known.toLowerCase() === newOwner.id,
      )
    ) {
      return problem(route, 400, 'Party.NotFound');
    }
    // VehicleInput.CheckDocumentAsync: the fake keeps no documents.
    if (documentId) {
      return problem(route, 400, 'Document.NotUsable');
    }
    // Vehicle.RequestOwnershipTransfer, in its order.
    const vehicle = this.vehicleDetails[summary.id] ?? aVehicle(summary);
    if (vehicle.status === 'DECOMMISSIONED') {
      return problem(route, 422, 'Vehicle.Decommissioned');
    }
    const records = this.ownershipsOf(summary.id);
    const current = records.find((o) => o.status === 'VERIFIED');
    if (!current) {
      return problem(route, 422, 'Ownership.NotVerified');
    }
    if (records.some((o) => o.status === 'PENDING_VERIFICATION')) {
      return problem(route, 422, 'Ownership.ClaimPending');
    }
    const currentId =
      current.ownerType === 'USER'
        ? current.ownerUserId
        : current.ownerOrganizationId;
    if (
      current.ownerType === newOwner.type &&
      currentId?.toLowerCase() === newOwner.id
    ) {
      return problem(route, 422, 'Ownership.TransferToSameOwner');
    }
    if (transferDate <= current.ownershipStartDate) {
      return problem(route, 422, 'Ownership.PeriodsOverlap');
    }
    if (transferDate > new Date().toISOString().slice(0, 10)) {
      return problem(route, 422, 'Ownership.StartInFuture');
    }

    const failure = this.ownershipTransferFailures.shift();
    if (failure && !failure.applied) {
      return problem(route, failure.status, failure.errorCode);
    }
    const now = new Date().toISOString();
    const transfer: VehicleOwnership = {
      id: `${vehicle.id.slice(0, 24)}${String(records.length + 1).padStart(12, 'd')}`,
      vehicleId: vehicle.id,
      ownerType: newOwner.type,
      ownerUserId: newOwner.type === 'USER' ? newOwner.id : null,
      ownerOrganizationId:
        newOwner.type === 'ORGANIZATION' ? newOwner.id : null,
      claimType: 'TRANSFER',
      ownershipStartDate: transferDate,
      ownershipEndDate: null,
      status: 'PENDING_VERIFICATION',
      supportingDocumentId: null,
      requestedByUserId: caller,
      verifiedAt: null,
      verifiedByUserId: null,
      rejectionReason: null,
      createdAt: now,
      updatedAt: now,
    };
    records.push(transfer);
    // The vehicle stays VERIFIED and managed as before until verification.
    this.vehicleDetails[summary.id] = { ...vehicle, updatedAt: now };
    if (failure) {
      return problem(route, failure.status, failure.errorCode);
    }
    return route.fulfill({ status: 201, json: transfer });
  }

  /** Like OwnershipHandler.WithdrawAsync (see the class comment). */
  private withdrawOwnership(
    route: Route,
    vehicleId: string,
    ownershipId: string,
  ) {
    // Route constraints `{vehicleId:guid}` and `{ownershipId:guid}`.
    if (!GUID.test(vehicleId) || !GUID.test(ownershipId)) {
      return route.fulfill({ status: 404 });
    }
    const owner = this.ownerOf(route.request().headers()['authorization']);
    if (!owner) {
      return route.fulfill({ status: 401 });
    }
    // VehicleLoader.ForManagerChangeAsync(OWNERSHIP.MANAGE).
    const access = this.vehicleAccessOf(owner, vehicleId);
    if (!access) {
      return problem(route, 404, 'Vehicle.NotFound');
    }
    const { summary, permissions } = access;
    if (
      summary.relation !== 'MANAGER' ||
      !permissions.includes('VEHICLES.OWNERSHIP.MANAGE')
    ) {
      return problem(route, 403, 'Vehicle.Forbidden');
    }
    const id = summary.id.toLowerCase();
    if (this.inactiveManagerVehicles.some((v) => v.toLowerCase() === id)) {
      return problem(route, 422, 'Vehicle.PartyNotActive');
    }
    const records = this.ownershipsOf(summary.id);
    const index = records.findIndex(
      (o) => o.id.toLowerCase() === ownershipId.toLowerCase(),
    );
    if (index < 0) {
      return problem(route, 404, 'Ownership.NotFound');
    }
    // Vehicle.WithdrawOwnershipClaim, in its order.
    const vehicle = this.vehicleDetails[summary.id] ?? aVehicle(summary);
    if (vehicle.status === 'DECOMMISSIONED') {
      return problem(route, 422, 'Vehicle.Decommissioned');
    }
    if (records[index].status !== 'PENDING_VERIFICATION') {
      return problem(route, 422, 'Ownership.NotPending');
    }

    const failure = this.ownershipWithdrawFailures.shift();
    if (failure && !failure.applied) {
      return problem(route, failure.status, failure.errorCode);
    }
    const now = new Date().toISOString();
    const withdrawn: VehicleOwnership = {
      ...records[index],
      status: 'CANCELLED',
      updatedAt: now,
    };
    records[index] = withdrawn;
    // VehicleDto: VERIFIED, else PENDING_VERIFICATION, else NOT_VERIFIED.
    this.vehicleDetails[summary.id] = {
      ...vehicle,
      ownershipStatus: records.some((o) => o.status === 'VERIFIED')
        ? 'VERIFIED'
        : records.some((o) => o.status === 'PENDING_VERIFICATION')
          ? 'PENDING_VERIFICATION'
          : 'NOT_VERIFIED',
      updatedAt: now,
    };
    if (failure) {
      return problem(route, failure.status, failure.errorCode);
    }
    return route.fulfill({ json: withdrawn });
  }

  /** Like OwnershipHandler.GetCurrentAsync (see the class comment). */
  private currentOwnership(route: Route, vehicleId: string) {
    this.ownershipCurrentRequests.push(vehicleId);
    if (!GUID.test(vehicleId)) {
      return route.fulfill({ status: 404 });
    }
    const owner = this.ownerOf(route.request().headers()['authorization']);
    if (!owner) {
      return route.fulfill({ status: 401 });
    }
    const access = this.vehicleAccessOf(owner, vehicleId);
    if (!access) {
      return problem(route, 404, 'Vehicle.NotFound');
    }
    // ForReadAsync: manager or operator, with VEHICLE.READ.
    if (!access.permissions.includes('VEHICLES.VEHICLE.READ')) {
      return problem(route, 403, 'Vehicle.Forbidden');
    }
    const failure = this.ownershipCurrentFailures.shift();
    if (failure) {
      return problem(route, failure.status, failure.errorCode);
    }
    const verified = this.ownershipsOf(access.summary.id).find(
      (o) => o.status === 'VERIFIED',
    );
    return verified
      ? route.fulfill({ json: verified })
      : problem(route, 404, 'Ownership.NoVerifiedOwner');
  }

  /** Like RegisterVehicleHandler (see the class comment). */
  private registerVehicle(route: Route) {
    const request = route.request();
    let parsed: unknown;
    try {
      parsed = request.postDataJSON();
    } catch {
      parsed = undefined;
    }
    this.vehicleRegisterBodies.push(parsed);
    const owner = this.ownerOf(request.headers()['authorization']);
    if (!owner) {
      return route.fulfill({ status: 401 });
    }
    const isObject = (v: unknown): v is Record<string, unknown> =>
      !!v && typeof v === 'object' && !Array.isArray(v);
    if (!isObject(parsed)) {
      return modelErrors(route, ['request']);
    }
    const body = parsed;
    const spec = isObject(body['specification']) ? body['specification'] : null;

    // Model binding and validation: every failing property is listed.
    const invalid: string[] = [];
    const str = (
      holder: Record<string, unknown>,
      key: string,
      max: number,
      required: boolean,
      name: string,
    ) => {
      const value = holder[key];
      if (!bindsToString(value)) {
        invalid.push(`$.${name}`);
      } else if (
        required &&
        (value === undefined || value === null || value === '')
      ) {
        invalid.push(name);
      } else if (typeof value === 'string' && value.length > max) {
        invalid.push(name);
      }
    };
    str(body, 'licensePlate', 20, true, 'LicensePlate');
    str(body, 'ownerType', 40, true, 'OwnerType');
    const organizationId = body['ownerOrganizationId'];
    if (
      !(organizationId === undefined || organizationId === null) &&
      !(typeof organizationId === 'string' && GUID.test(organizationId))
    ) {
      invalid.push('$.ownerOrganizationId');
    }
    const date = body['ownershipStartDate'];
    if (date === undefined || date === null) {
      invalid.push('OwnershipStartDate');
    } else if (typeof date !== 'string' || !isIsoDate(date)) {
      invalid.push('$.ownershipStartDate');
    }
    bindSpecification(spec, invalid);
    if (invalid.length || !spec) {
      return modelErrors(route, invalid);
    }

    const text = (v: unknown) => (typeof v === 'string' ? v : null);
    // LicensePlateFormat.Normalize
    const plate = (text(body['licensePlate']) ?? '')
      .trim()
      .toUpperCase()
      .replace(/[ ._-]/g, '');
    if (
      !/^[A-Z0-9]{4,12}$/.test(plate) ||
      !/[A-Z]/.test(plate) ||
      !/[0-9]/.test(plate)
    ) {
      return problem(route, 400, 'Vehicle.LicensePlateInvalid');
    }
    // EnumCode.TryParse<PartyType>, then exactly the matching id.
    const ownerType = (text(body['ownerType']) ?? '').trim().toUpperCase();
    const hasOrganization = typeof organizationId === 'string';
    if (
      !(ownerType === 'USER' || ownerType === 'ORGANIZATION') ||
      (ownerType === 'USER') === hasOrganization
    ) {
      return problem(route, 400, 'Party.TypeInvalid');
    }
    if (ownerType === 'ORGANIZATION') {
      const organization = this.organizationsOf(owner).find(
        (o) => o.id.toLowerCase() === String(organizationId).toLowerCase(),
      );
      const canClaim =
        organization?.status === 'ACTIVE' &&
        organization.membership.roles.some(
          (r) => r === 'OWNER' || r === 'ADMIN',
        );
      if (!canClaim) {
        return problem(route, 403, 'Vehicle.OwnerOrganizationNotAllowed');
      }
    }
    const parsedSpecification = this.parseSpecification(spec, null);
    if ('errorCode' in parsedSpecification) {
      return problem(route, 400, parsedSpecification.errorCode);
    }
    const known = [
      ...Object.values(this.vehiclesByUser)
        .flat()
        .map((v) => v.licensePlate),
      ...this.takenPlates,
    ];
    if (known.includes(plate)) {
      return problem(route, 409, 'Vehicle.LicensePlateInUse');
    }
    // Vehicle.EnsureNotInFuture, against today in UTC.
    if ((date as string) > new Date().toISOString().slice(0, 10)) {
      return problem(route, 422, 'Ownership.StartInFuture');
    }

    const failure = this.vehicleRegisterFailures.shift();
    if (failure && !failure.applied) {
      return problem(route, failure.status, failure.errorCode);
    }
    const count = Object.values(this.vehiclesByUser).flat().length + 1;
    const now = new Date().toISOString();
    const vehicle: Vehicle = {
      id: `0193a8c0-0000-7000-8000-${String(count).padStart(12, 'd')}`,
      vehicleCode: `VH-${String(count).padStart(12, '0')}`,
      licensePlate: plate,
      ...parsedSpecification.value,
      status: 'ACTIVE',
      ownershipStatus: 'PENDING_VERIFICATION',
      relation: 'MANAGER',
      // The claimant is the caller or an active organization where they are
      // OWNER or ADMIN (checked above): every code.
      permissions: FAKE_MANAGE_ALL,
      createdAt: now,
      updatedAt: now,
    };
    (this.vehiclesByUser[owner] ??= []).push({
      id: vehicle.id,
      vehicleCode: vehicle.vehicleCode,
      licensePlate: vehicle.licensePlate,
      vehicleType: vehicle.vehicleType,
      bodyType: vehicle.bodyType,
      status: vehicle.status,
      relation: 'MANAGER',
      updatedAt: now,
    });
    this.vehicleDetails[vehicle.id] = vehicle;
    this.vehicleOwnerships[vehicle.id.toLowerCase()] = [
      {
        id: `0193a8c0-0000-7000-8000-${String(count).padStart(12, 'b')}`,
        vehicleId: vehicle.id,
        ownerType: ownerType as VehicleOwnership['ownerType'],
        ownerUserId: ownerType === 'USER' ? owner : null,
        ownerOrganizationId:
          ownerType === 'ORGANIZATION' ? String(organizationId) : null,
        claimType: 'REGISTRATION',
        ownershipStartDate: date as string,
        ownershipEndDate: null,
        status: 'PENDING_VERIFICATION',
        supportingDocumentId: null,
        requestedByUserId: owner,
        verifiedAt: null,
        verifiedByUserId: null,
        rejectionReason: null,
        createdAt: now,
        updatedAt: now,
      },
    ];
    if (failure) {
      return problem(route, failure.status, failure.errorCode);
    }
    return route.fulfill({ status: 201, json: vehicle });
  }

  /**
   * `VehicleInput.ParseAsync` (codes, master data, `VehicleClassification`,
   * `VehicleSpecification.Validate`) for a bound specification: the first
   * `errorCode`, or the values as stored. `current` is the vehicle being
   * updated: its own inactive type or body is accepted.
   */
  private parseSpecification(
    spec: Record<string, unknown>,
    current: { vehicleType: string; bodyType: string | null } | null,
  ): { errorCode: string } | { value: Omit<Vehicle, NonSpecificationKey> } {
    const text = (v: unknown) => (typeof v === 'string' ? v : null);
    // VehicleInput.TryParseOptional for the three enum codes.
    const optionalCode = (key: string, codes: readonly string[]) => {
      const value = text(spec[key])?.trim().toUpperCase() ?? '';
      return !value ? null : codes.includes(value) ? value : undefined;
    };
    const trailerType = optionalCode('trailerType', [
      'SEMI_TRAILER',
      'FULL_TRAILER',
      'OTHER',
    ]);
    const transmission = optionalCode('transmissionType', [
      'MANUAL',
      'AUTOMATIC',
      'AUTOMATED_MANUAL',
    ]);
    const special = optionalCode('specialVehicleType', [
      'OVERSIZE_OVERWEIGHT',
      'HAZARDOUS_GOODS',
      'VEHICLE_CARRIER',
      'LIVESTOCK',
      'OTHER',
    ]);
    if (
      trailerType === undefined ||
      transmission === undefined ||
      special === undefined
    ) {
      return { errorCode: 'Vehicle.CodeInvalid' };
    }
    const typeCode = fakeMasterCode(text(spec['vehicleType']) ?? '');
    const type = this.vehicleMasterData.vehicleTypes.find(
      (t) => t.code === typeCode,
    );
    if (!type) {
      return { errorCode: 'Vehicle.VehicleTypeUnknown' };
    }
    const bodyText = text(spec['bodyType']);
    let bodyType = null as
      (typeof this.vehicleMasterData.bodyTypes)[number] | null;
    if (bodyText?.trim()) {
      const bodyCode = fakeMasterCode(bodyText);
      bodyType =
        this.vehicleMasterData.bodyTypes.find((b) => b.code === bodyCode) ??
        null;
      if (!bodyType) {
        return { errorCode: 'Vehicle.BodyTypeUnknown' };
      }
    }
    const hasTrailer = spec['hasTrailer'] === true;
    // VehicleClassification.TryCreate
    const classification =
      !type.isActive && type.code !== current?.vehicleType
        ? 'Vehicle.VehicleTypeInactive'
        : !bodyType
          ? type.requiresBodyType
            ? 'Vehicle.BodyTypeRequired'
            : null
          : type.compatibleBodyTypes.length === 0
            ? 'Vehicle.BodyTypeNotAllowed'
            : !type.compatibleBodyTypes.includes(bodyType.code)
              ? 'Vehicle.BodyTypeIncompatible'
              : !bodyType.isActive && bodyType.code !== current?.bodyType
                ? 'Vehicle.BodyTypeInactive'
                : null;
    if (classification) {
      return { errorCode: classification };
    }
    if (hasTrailer && !type.supportsTrailer) {
      return { errorCode: 'Vehicle.TrailerNotSupported' };
    }
    // VehicleSpecification.Validate, in its order.
    const n = (key: string) =>
      typeof spec[key] === 'number' ? (spec[key] as number) : null;
    const twoDecimals = (v: number) =>
      Math.abs(v * 100 - Math.round(v * 100)) < 1e-9;
    const within = (v: number | null, max: number) =>
      v !== null && v > 0 && v <= max && twoDecimals(v);
    const collapsed = (key: string) =>
      (text(spec[key]) ?? '').trim().split(/\s+/).filter(Boolean).join(' ');
    // eslint-disable-next-line no-control-regex
    const control = /[\u0000-\u001f\u007f-\u009f]/;
    const year = n('manufactureYear');
    const currentYear = new Date().getUTCFullYear();
    const gross = n('designGrossWeight');
    const payload = n('payloadCapacity') ?? -1;
    const [length, width, height] = [n('length'), n('width'), n('height')];
    const volume = n('volume');
    const trailerWeight = n('trailerGrossWeight');
    const specificationError =
      collapsed('manufacturer').length > 100 ||
      collapsed('model').length > 100 ||
      collapsed('color').length > 50 ||
      ['manufacturer', 'model', 'color'].some((k) => control.test(collapsed(k)))
        ? 'Vehicle.DescriptionInvalid'
        : year !== null && (year < 1950 || year > currentYear + 1)
          ? 'Vehicle.ManufactureYearInvalid'
          : !within(gross, 500_000)
            ? 'Vehicle.DesignGrossWeightInvalid'
            : payload < 0 || payload > (gross ?? 0) || !twoDecimals(payload)
              ? 'Vehicle.PayloadCapacityInvalid'
              : !within(length, 50) || !within(width, 10) || !within(height, 10)
                ? 'Vehicle.DimensionsInvalid'
                : volume !== null &&
                    (volume <= 0 ||
                      Math.round(volume * 100) * 10_000 >
                        Math.round((length ?? 0) * 100) *
                          Math.round((width ?? 0) * 100) *
                          Math.round((height ?? 0) * 100) ||
                      !twoDecimals(volume))
                  ? 'Vehicle.VolumeInvalid'
                  : hasTrailer
                    ? !trailerType || !within(trailerWeight, 500_000)
                      ? 'Vehicle.TrailerInvalid'
                      : null
                    : trailerType !== null || trailerWeight !== null
                      ? 'Vehicle.TrailerInvalid'
                      : null;
    if (specificationError) {
      return { errorCode: specificationError };
    }
    return {
      value: {
        vehicleType: type.code,
        bodyType: bodyType?.code ?? null,
        manufacturer: collapsed('manufacturer') || null,
        model: collapsed('model') || null,
        manufactureYear: year,
        color: collapsed('color') || null,
        designGrossWeight: gross ?? 0,
        payloadCapacity: payload,
        length: length ?? 0,
        width: width ?? 0,
        height: height ?? 0,
        volume,
        hasTrailer,
        trailerType: (trailerType ?? null) as Vehicle['trailerType'],
        trailerGrossWeight: hasTrailer ? trailerWeight : null,
        transmissionType: (transmission ?? null) as Vehicle['transmissionType'],
        specialVehicleType: (special ?? null) as Vehicle['specialVehicleType'],
      },
    };
  }

  /** Like VehicleQueriesHandler.ListAsync (see the class comment). */
  private listVehicles(route: Route) {
    const request = route.request();
    const url = new URL(request.url());
    this.vehicleListQueries.push(url.search);
    const owner = this.ownerOf(request.headers()['authorization']);
    if (!owner) {
      return route.fulfill({ status: 401 });
    }
    const params = url.searchParams;
    const page = boundInt(params.get('page'));
    const pageSize = boundInt(params.get('pageSize'));
    if (page === 'invalid' || pageSize === 'invalid') {
      return modelInvalid(route);
    }
    if (
      !(page === null || (page >= 1 && page <= 100_000)) ||
      !(pageSize === null || (pageSize >= 1 && pageSize <= 100))
    ) {
      return problem(route, 400, 'Paging.Invalid');
    }
    const status = params.get('status')?.trim().toUpperCase() || null;
    if (status && !VEHICLE_STATUS_CODES.includes(status)) {
      return problem(route, 400, 'Vehicle.StatusInvalid');
    }
    const typeParam = params.get('vehicleType');
    const type = typeParam?.trim() ? fakeMasterCode(typeParam) : null;
    if (
      typeParam?.trim() &&
      !this.vehicleMasterData.vehicleTypes.some((t) => t.code === type)
    ) {
      return problem(route, 400, 'Vehicle.VehicleTypeUnknown');
    }
    const bodyParam = params.get('bodyType');
    const body = bodyParam?.trim() ? fakeMasterCode(bodyParam) : null;
    if (
      bodyParam?.trim() &&
      !this.vehicleMasterData.bodyTypes.some((b) => b.code === body)
    ) {
      return problem(route, 400, 'Vehicle.BodyTypeUnknown');
    }
    const plateParam = params.get('licensePlate');
    const plate = plateParam === null ? null : fakePlateSearch(plateParam);
    if (plateParam !== null && plate === null) {
      return problem(route, 400, 'Vehicle.LicensePlateInvalid');
    }
    const failure = this.vehicleListFailures.shift();
    if (failure) {
      return problem(route, failure.status, failure.errorCode);
    }
    const size = pageSize ?? 20;
    const number = page ?? 1;
    const matching = (this.vehiclesByUser[owner] ?? [])
      .filter((v) => !status || v.status === status)
      .filter((v) => !plate || v.licensePlate.startsWith(plate))
      .filter((v) => !type || v.vehicleType === type)
      .filter((v) => !body || v.bodyType === body)
      // Ordinal, like SQL Server on the plate column, then the id.
      .sort((a, b) =>
        a.licensePlate < b.licensePlate
          ? -1
          : a.licensePlate > b.licensePlate
            ? 1
            : a.id < b.id
              ? -1
              : a.id > b.id
                ? 1
                : 0,
      );
    return route.fulfill({
      json: aPage(
        matching.slice((number - 1) * size, number * size),
        number,
        size,
        matching.length,
      ),
    });
  }

  /** Like ListMembersHandler (see the class comment). */
  private listMembers(route: Route, organizationId: string) {
    const request = route.request();
    const url = new URL(request.url());
    this.memberListQueries.push(url.search);
    const owner = this.ownerOf(request.headers()['authorization']);
    if (!owner) {
      return route.fulfill({ status: 401 });
    }
    const organization = this.organizationsOf(owner).find(
      (o) => o.id === organizationId,
    );
    if (!organization) {
      return problem(route, 404, 'Organization.NotFound');
    }
    if (
      !organization.membership.permissions.includes('ORGANIZATIONS.MEMBER.READ')
    ) {
      return problem(route, 403, 'Organization.Forbidden');
    }
    const status = url.searchParams.get('status')?.trim().toUpperCase() || null;
    if (
      status &&
      !(OrganizationMemberStatuses as readonly string[]).includes(status)
    ) {
      return problem(route, 400, 'OrganizationMember.StatusInvalid');
    }
    const role = url.searchParams.get('role')?.trim().toUpperCase() || null;
    if (
      role &&
      !(Object.values(OrganizationRoles) as string[]).includes(role)
    ) {
      return problem(route, 400, 'OrganizationRole.Unknown');
    }
    const page = Number(url.searchParams.get('page') ?? 1);
    const pageSize = Number(url.searchParams.get('pageSize') ?? 20);
    if (
      !(Number.isInteger(page) && page >= 1 && page <= 100_000) ||
      !(Number.isInteger(pageSize) && pageSize >= 1 && pageSize <= 100)
    ) {
      return problem(route, 400, 'Paging.Invalid');
    }
    const failure = this.memberFailures.shift();
    if (failure) {
      return problem(route, failure.status, failure.errorCode);
    }
    const matching = (this.membersByOrganization[organizationId] ?? [])
      .filter((m) => (status ? m.status === status : m.status !== 'REMOVED'))
      .filter((m) => !role || m.roles.includes(role))
      // By instant, not by text: offsets may differ (+07:00 vs Z).
      .sort(
        (a, b) =>
          Date.parse(a.joinedAt) - Date.parse(b.joinedAt) ||
          a.id.localeCompare(b.id),
      );
    return route.fulfill({
      json: aPage(
        matching.slice((page - 1) * pageSize, page * pageSize),
        page,
        pageSize,
        matching.length,
      ),
    });
  }

  /** Like UpdateOrganizationHandler (see the class comment). */
  private updateOrganization(route: Route, organizationId: string) {
    const request = route.request();
    const body = (request.postDataJSON() ?? {}) as Record<string, unknown>;
    this.updateBodies.push(body);
    const owner = this.ownerOf(request.headers()['authorization']);
    if (!owner) {
      return route.fulfill({ status: 401 });
    }
    const organization = this.organizationsOf(owner).find(
      (o) => o.id === organizationId,
    );
    if (!organization) {
      return problem(route, 404, 'Organization.NotFound');
    }
    if (
      !organization.membership.permissions.includes(
        'ORGANIZATIONS.ORGANIZATION.UPDATE',
      )
    ) {
      return problem(route, 403, 'Organization.Forbidden');
    }
    if (organization.status !== 'ACTIVE') {
      return problem(route, 422, 'Organization.NotActive');
    }
    const text = (key: string) =>
      typeof body[key] === 'string' ? (body[key] as string) : '';
    const optional = (key: string) => text(key).trim() || null;
    const type = text('organizationType').trim().toUpperCase();
    if (!(OrganizationTypes as readonly string[]).includes(type)) {
      return problem(route, 400, 'Organization.TypeInvalid');
    }
    const name = text('organizationName').trim().replace(/\s+/g, ' ');
    if (name.length < 2 || name.length > 200) {
      return problem(route, 400, 'Organization.NameInvalid');
    }
    const taxCode =
      optional('taxCode')?.replace(/\s/g, '').toUpperCase() ?? null;
    if (taxCode !== null && !/^[A-Z0-9-]{5,20}$/.test(taxCode)) {
      return problem(route, 400, 'Organization.TaxCodeInvalid');
    }
    const email = optional('email')?.toLowerCase() ?? null;
    if (email !== null && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return problem(route, 400, 'Organization.EmailInvalid');
    }
    // Like NormalizePhoneNumber: raw input over 32 characters is refused;
    // spaces, dashes, dots and parentheses go; a leading 00 becomes +; E.164.
    const rawPhone = optional('phoneNumber');
    const phoneNumber =
      rawPhone === null
        ? null
        : rawPhone.replace(/[ \-.()]/g, '').replace(/^00/, '+');
    if (
      rawPhone !== null &&
      (text('phoneNumber').length > 32 ||
        !/^\+[1-9]\d{7,14}$/.test(phoneNumber ?? ''))
    ) {
      return problem(route, 400, 'Organization.PhoneNumberInvalid');
    }
    // Passed every check: an injected answer applies only now.
    const failure = this.updateFailures.shift();
    if (failure && !failure.applied) {
      return problem(route, failure.status, failure.errorCode);
    }
    // Every field is replaced: what was not sent is cleared.
    this.edits.set(organizationId, {
      organizationName: name,
      organizationType: type as Organization['organizationType'],
      taxCode,
      email,
      phoneNumber,
      updatedAt: '2026-12-12T09:00:00+00:00',
    });
    if (failure) {
      return problem(route, failure.status, failure.errorCode);
    }
    return route.fulfill({
      json: this.organizationsOf(owner).find((o) => o.id === organizationId),
    });
  }

  /** Like CreateOrganizationHandler, for the checks the E2E tests exercise. */
  private createOrganization(route: Route) {
    const request = route.request();
    const body = (request.postDataJSON() ?? {}) as Record<string, unknown>;
    this.createBodies.push(body);
    const failure = this.createFailures.shift();
    if (failure) {
      return problem(route, failure);
    }
    const owner = this.ownerOf(request.headers()['authorization']);
    if (!owner) {
      return route.fulfill({ status: 401 });
    }
    const text = (key: string) =>
      typeof body[key] === 'string' ? (body[key] as string) : '';
    const code = text('organizationCode').trim().toUpperCase();
    if (
      code.length < 3 ||
      code.length > 32 ||
      !/^[A-Z0-9]+(-[A-Z0-9]+)*$/.test(code)
    ) {
      return problem(route, 400, 'Organization.CodeInvalid');
    }
    const type = text('organizationType').trim().toUpperCase();
    if (!(OrganizationTypes as readonly string[]).includes(type)) {
      return problem(route, 400, 'Organization.TypeInvalid');
    }
    const name = text('organizationName').trim().replace(/\s+/g, ' ');
    if (name.length < 2 || name.length > 200) {
      return problem(route, 400, 'Organization.NameInvalid');
    }
    const taken = [
      ...this.organizations,
      ...Object.values(this.organizationsByUser).flat(),
      ...this.created.map((entry) => entry.organization),
    ].some((o) => o.organizationCode === code);
    if (taken) {
      return problem(route, 409, 'Organization.CodeAlreadyExists');
    }
    const now = '2026-12-12T08:00:00+00:00';
    const organization: Organization = {
      id: `0193a8c0-0000-7000-8000-${String(this.created.length + 1).padStart(12, 'e')}`,
      organizationCode: code,
      organizationName: name,
      organizationType: type as Organization['organizationType'],
      taxCode: text('taxCode') || null,
      email: text('email') || null,
      phoneNumber: text('phoneNumber') || null,
      status: 'ACTIVE',
      createdAt: now,
      updatedAt: now,
      membership: aMembership(['OWNER']),
    };
    this.created.push({ owner, organization });
    const lost = this.createdButFailed.shift();
    if (lost) {
      return problem(route, lost);
    }
    return route.fulfill({ status: 201, json: organization });
  }

  private async issueTokens(page: Page, route: Route) {
    this.issued++;
    this.currentRefreshToken = `rt-${this.issued}-q3Jx4mT0aZ9bLk2wP8sV1nYc`;
    const tokens = someTokens(this.sessionUser);
    this.issuedTokens.push(tokens.accessToken, this.currentRefreshToken);
    this.tokenOwners.set(tokens.accessToken, this.sessionUser.id);
    await page.context().addCookies([
      {
        name: REFRESH_COOKIE,
        value: this.currentRefreshToken,
        domain: 'localhost',
        path: '/api/auth',
        httpOnly: true,
        secure: false,
        sameSite: 'Lax',
      },
    ]);
    return route.fulfill({ json: tokens });
  }

  /** The user an `Authorization: Bearer …` header's token was issued to. */
  ownerOf(authorization: string | undefined): string | null {
    const token = authorization?.replace(/^Bearer /, '');
    return (token && this.tokenOwners.get(token)) || null;
  }

  private deleteCookie(page: Page) {
    return page.context().clearCookies({ name: REFRESH_COOKIE });
  }
}

function readCookie(header: string | undefined, name: string): string | null {
  for (const part of header?.split(';') ?? []) {
    const [key, ...value] = part.trim().split('=');
    if (key === name) {
      return value.join('=');
    }
  }
  return null;
}

function problem(route: Route, status: number, errorCode?: string) {
  return route.fulfill({
    status,
    contentType: 'application/problem+json',
    json: { status, errorCode, traceId: 'e2e' },
  });
}

export async function signIn(
  page: Page,
  url = '/',
  identifier = 'dispatcher@example.test',
): Promise<void> {
  await page.goto(url);
  await page.getByLabel('E-mail or phone number').fill(identifier);
  await page.getByLabel('Password').fill('Correct-horse-42');
  await page.getByRole('button', { name: 'Sign in' }).click();
}
