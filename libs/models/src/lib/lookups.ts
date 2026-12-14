import { OrganizationType } from './organizations';

// Party lookups (FreightPlatformBE docs/api/lookups.md): choosing a user or an
// organization by something a person knows, never by typing an id. A result is
// only a suggestion: the use case that receives the id checks it again.

/**
 * `GET /api/identity/user-lookup`: exactly one active user, by an exact
 * identifier; only these two fields. An unknown and a suspended account get
 * the same 404 `User.NotFound`.
 */
export interface UserLookup {
  readonly id: string;
  readonly fullName: string;
}

/**
 * The query of a user lookup: exactly one identifier, and the vehicle whose
 * operating agreement the user is chosen for (the lookup's context).
 */
export type UserLookupQuery =
  | {
      readonly vehicleId: string;
      /** Exact address; trimmed and compared lower-case by the API. */
      readonly email: string;
      readonly phoneNumber?: never;
    }
  | {
      readonly vehicleId: string;
      /** E.164, e.g. `+84901234567`. */
      readonly phoneNumber: string;
      readonly email?: never;
    };

/**
 * `GET /api/organization-directory` item: an **active** organization, found by
 * code prefix or name fragment; only these four fields (no status, contacts or
 * members).
 */
export interface OrganizationLookup {
  readonly id: string;
  readonly organizationCode: string;
  readonly organizationName: string;
  readonly organizationType: OrganizationType;
}

export interface OrganizationDirectoryQuery {
  /** Required context: the vehicle the operator is chosen for. */
  readonly vehicleId: string;
  /** 2 to 100 characters after trimming. */
  readonly search: string;
  /** Optional: every active type when left out. */
  readonly type?: OrganizationType;
  readonly page?: number;
  /** At most `ORGANIZATION_DIRECTORY_MAX_PAGE_SIZE`. */
  readonly pageSize?: number;
}

/** `SearchOrganizationDirectoryHandler`: the search text, after trimming. */
export const ORGANIZATION_DIRECTORY_SEARCH_MIN_LENGTH = 2;
export const ORGANIZATION_DIRECTORY_SEARCH_MAX_LENGTH = 100;
/** The directory's own page cap (lower than the usual 100). */
export const ORGANIZATION_DIRECTORY_MAX_PAGE_SIZE = 20;

/**
 * Stable `errorCode` values of the party lookups, besides the context's own
 * (`Vehicle.NotFound` 404, `Vehicle.Forbidden` 403, `Vehicle.PartyNotActive`
 * 422) and model validation (400 without an `errorCode`).
 */
export const PartyLookupErrorCodes = {
  /** 400, after authorization: not a valid e-mail address or E.164 number. */
  UserLookupIdentifierInvalid: 'User.LookupIdentifierInvalid',
  /** 404: no **active** account has this identifier (unknown or suspended). */
  UserNotFound: 'User.NotFound',
  /** 400, after authorization: search text shorter than 2 or over 100. */
  DirectorySearchInvalid: 'OrganizationDirectory.SearchInvalid',
  /** 400: `type` is not an organization type. */
  OrganizationTypeInvalid: 'Organization.TypeInvalid',
  /** 400: `page` < 1, or `pageSize` outside 1–20. */
  PagingInvalid: 'Paging.Invalid',
  /** 400: no context, or both. */
  ContextInvalid: 'Lookup.ContextInvalid',
} as const;
