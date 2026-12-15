// Vehicles contracts of the FreightPlatform Web API (`/api/vehicles`,
// `/api/vehicle-types`, `/api/vehicle-operating-agreements`).
// Source of truth: FreightPlatformBE Vehicles.Application (Vehicles/VehicleDtos.cs,
// Ownerships/OwnershipDtos.cs, Agreements/AgreementDtos.cs,
// Inspections/InspectionDtos.cs, Documents/DocumentDtos.cs), Vehicles.Contracts
// (VehicleEligibilityResult.cs), the Vehicles.Domain enums and
// Freight.Api/Controllers/VehiclesController.cs.
//
// Enum values are UPPER_SNAKE_CASE codes (`EnumCode.ToCode`). Ids are GUID strings,
// timestamps ISO-8601 strings (`DateTimeOffset`), dates `yyyy-MM-dd` strings
// (`DateOnly`), decimals and `long`s numbers.
//
// Vehicle and body type codes are platform master data (`GET /api/vehicle-types`),
// not enums: they are plain strings here and must never be hardcoded.
//
// Only `Vehicle` carries the caller's permissions (`permissions`); `VehicleSummary`
// does not. `Vehicle` does not name its owner: the owner is read through the
// ownership endpoints.

/**
 * The vehicle-wide permission codes the API can list in `Vehicle.permissions`
 * (`VehiclePermissions.All` of FreightPlatformBE, in its order). Read codes
 * come through the managing or an operating party; the manage codes only
 * through the managing party, and only while it is active.
 */
export const VehiclePermissions = {
  VehicleRead: 'VEHICLES.VEHICLE.READ',
  VehicleManage: 'VEHICLES.VEHICLE.MANAGE',
  DocumentRead: 'VEHICLES.DOCUMENT.READ',
  OwnershipManage: 'VEHICLES.OWNERSHIP.MANAGE',
  AgreementRead: 'VEHICLES.AGREEMENT.READ',
  AgreementManage: 'VEHICLES.AGREEMENT.MANAGE',
} as const;
export type VehiclePermission =
  (typeof VehiclePermissions)[keyof typeof VehiclePermissions];

/** `VehicleStatus` codes. `DECOMMISSIONED` is final. */
export const VehicleStatuses = [
  'ACTIVE',
  'INACTIVE',
  'DECOMMISSIONED',
] as const;
export type VehicleStatus = (typeof VehicleStatuses)[number];

/**
 * How the caller is related to a vehicle: `MANAGER` acts for the verified owner
 * (or the registering party until verification), `OPERATOR` for the operator of
 * an operating agreement in effect today.
 */
export type VehicleRelation = 'MANAGER' | 'OPERATOR';

/** `VehicleDto.ownershipStatus`. */
export type VehicleOwnershipState =
  'VERIFIED' | 'PENDING_VERIFICATION' | 'NOT_VERIFIED';

/** `TrailerType` codes. */
export type TrailerType = 'SEMI_TRAILER' | 'FULL_TRAILER' | 'OTHER';

/** `TransmissionType` codes. */
export type TransmissionType = 'MANUAL' | 'AUTOMATIC' | 'AUTOMATED_MANUAL';

/** `SpecialVehicleType` codes. */
export type SpecialVehicleType =
  | 'OVERSIZE_OVERWEIGHT'
  | 'HAZARDOUS_GOODS'
  | 'VEHICLE_CARRIER'
  | 'LIVESTOCK'
  | 'OTHER';

/** `PartyType` codes: who owns or operates a vehicle. */
export type VehiclePartyType = 'USER' | 'ORGANIZATION';

/**
 * The technical description of a vehicle, as `VehicleDto` returns it
 * (weights in kg, dimensions in m, volume in m³).
 */
export interface VehicleSpecification {
  /** A vehicle type code from the master data. */
  readonly vehicleType: string;
  /** A body type code from the master data. */
  readonly bodyType: string | null;
  readonly manufacturer: string | null;
  readonly model: string | null;
  readonly manufactureYear: number | null;
  readonly color: string | null;
  readonly designGrossWeight: number;
  readonly payloadCapacity: number;
  readonly length: number;
  readonly width: number;
  readonly height: number;
  readonly volume: number | null;
  readonly hasTrailer: boolean;
  readonly trailerType: TrailerType | null;
  readonly trailerGrossWeight: number | null;
  readonly transmissionType: TransmissionType | null;
  readonly specialVehicleType: SpecialVehicleType | null;
}

/**
 * `VehicleDto`: one vehicle, as `GET /api/vehicles/{id}` and the register,
 * update and status endpoints return it.
 */
export interface Vehicle extends VehicleSpecification {
  readonly id: string;
  readonly vehicleCode: string;
  /** Normalized (uppercase letters and digits only). */
  readonly licensePlate: string;
  readonly status: VehicleStatus;
  readonly ownershipStatus: VehicleOwnershipState;
  readonly relation: VehicleRelation;
  /**
   * The caller's effective vehicle-wide permissions on this vehicle, computed
   * by the API for every response (`VehicleAccess.EffectivePermissions`).
   * Only for deciding which controls to show: the API authorizes every
   * request itself. Codes the app does not know may appear and grant nothing.
   */
  readonly permissions: readonly string[];
  readonly createdAt: string;
  readonly updatedAt: string;
}

/** `VehicleSummaryDto`: one row of `GET /api/vehicles`. */
export interface VehicleSummary {
  readonly id: string;
  readonly vehicleCode: string;
  readonly licensePlate: string;
  readonly vehicleType: string;
  readonly bodyType: string | null;
  readonly status: VehicleStatus;
  readonly relation: VehicleRelation;
  readonly updatedAt: string;
}

/**
 * Filters and paging of `GET /api/vehicles` (`VehiclesController.List`). The
 * list is always ordered by licence plate, then id; there is no other sort or
 * search.
 */
export interface VehicleListQuery {
  readonly status?: VehicleStatus | null;
  /** A licence plate prefix; the API normalizes it like a plate. */
  readonly licensePlate?: string | null;
  /** A vehicle type code from the master data. */
  readonly vehicleType?: string | null;
  /** A body type code from the master data. */
  readonly bodyType?: string | null;
  /** 1-based; the API defaults to 1. */
  readonly page?: number | null;
  /** 1–100; the API defaults to 20. */
  readonly pageSize?: number | null;
}

/** `VehicleTypeDto`. */
export interface VehicleType {
  readonly code: string;
  readonly name: string;
  /** Inactive types are kept on existing vehicles but cannot be newly chosen. */
  readonly isActive: boolean;
  readonly requiresBodyType: boolean;
  readonly supportsTrailer: boolean;
  /** Body type codes this vehicle type accepts. */
  readonly compatibleBodyTypes: readonly string[];
}

/** `VehicleBodyTypeDto`. */
export interface VehicleBodyType {
  readonly code: string;
  readonly name: string;
  readonly isActive: boolean;
}

/** `VehicleMasterDataDto` (`GET /api/vehicle-types`). */
export interface VehicleMasterData {
  readonly vehicleTypes: readonly VehicleType[];
  readonly bodyTypes: readonly VehicleBodyType[];
}

/**
 * `VehicleSpecificationRequest`: the technical description sent when a vehicle
 * is registered or updated (weights in kg, dimensions in m, volume in m³; decimals with at
 * most 2 places). Every property is sent; optional ones as `null`.
 */
export interface VehicleSpecificationRequest {
  /** An active vehicle type code from the master data. */
  readonly vehicleType: string;
  /** An active body type code the vehicle type accepts, or `null`. */
  readonly bodyType: string | null;
  readonly manufacturer: string | null;
  readonly model: string | null;
  readonly manufactureYear: number | null;
  readonly color: string | null;
  readonly designGrossWeight: number;
  readonly payloadCapacity: number;
  readonly length: number;
  readonly width: number;
  readonly height: number;
  readonly volume: number | null;
  readonly hasTrailer: boolean;
  readonly trailerType: TrailerType | null;
  readonly trailerGrossWeight: number | null;
  readonly transmissionType: TransmissionType | null;
  readonly specialVehicleType: SpecialVehicleType | null;
}

/**
 * `RegisterVehicleRequest` (`POST /api/vehicles`). The owner is the caller
 * (`USER`, no organization id) or one of their organizations
 * (`ORGANIZATION` with its id); the API decides whether the caller may claim
 * it. The ownership claim starts pending platform verification.
 */
export interface RegisterVehicleRequest {
  readonly licensePlate: string;
  readonly specification: VehicleSpecificationRequest;
  readonly ownerType: VehiclePartyType;
  readonly ownerOrganizationId: string | null;
  /** `DateOnly` (`yyyy-MM-dd`), not after today in UTC. */
  readonly ownershipStartDate: string;
}

/**
 * `UpdateVehicleRequest` (`PUT /api/vehicles/{id}`): replaces the whole
 * technical description. Nothing else (plate, owner, status) can be changed
 * this way. The API has no version or ETag: the last write wins.
 */
export interface UpdateVehicleRequest {
  readonly specification: VehicleSpecificationRequest;
}

/**
 * `ChangeVehicleStatusRequest` (`POST /api/vehicles/{id}/status`). The API
 * accepts ACTIVE ⇄ INACTIVE with `VEHICLES.VEHICLE.MANAGE`, and
 * DECOMMISSIONED (final) from either with `VEHICLES.OWNERSHIP.MANAGE`.
 */
export interface ChangeVehicleStatusRequest {
  readonly status: VehicleStatus;
}

// ---- Ownership ---------------------------------------------------------------

/** `OwnershipStatus` codes. */
export type VehicleOwnershipStatus =
  'PENDING_VERIFICATION' | 'VERIFIED' | 'REJECTED' | 'CANCELLED' | 'ENDED';

/** `OwnershipClaimType` codes. */
export type VehicleOwnershipClaimType = 'REGISTRATION' | 'TRANSFER';

/** `OwnershipDto`. The owner is either a user or an organization id. */
export interface VehicleOwnership {
  readonly id: string;
  readonly vehicleId: string;
  readonly ownerType: VehiclePartyType;
  readonly ownerUserId: string | null;
  readonly ownerOrganizationId: string | null;
  readonly claimType: VehicleOwnershipClaimType;
  /** `DateOnly`. */
  readonly ownershipStartDate: string;
  /** `DateOnly`. */
  readonly ownershipEndDate: string | null;
  readonly status: VehicleOwnershipStatus;
  readonly supportingDocumentId: string | null;
  readonly requestedByUserId: string;
  readonly verifiedAt: string | null;
  readonly verifiedByUserId: string | null;
  readonly rejectionReason: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

/**
 * `GET /api/vehicles/{id}/ownerships` paging (`PageRequest`): page from 1 to
 * 100000 (default 1), pageSize from 1 to 100 (default 20); otherwise 400
 * `Paging.Invalid`. The history is ordered newest first by the API.
 */
export interface VehicleOwnershipHistoryQuery {
  readonly page?: number;
  readonly pageSize?: number;
}

/**
 * `ClaimOwnershipRequest` (`POST /api/vehicles/{id}/ownerships`): files the
 * registering party's claim again (after a rejection or withdrawal). The
 * claimant is always the vehicle's managing party; it cannot be chosen.
 */
export interface ClaimVehicleOwnershipRequest {
  /** `DateOnly` (`yyyy-MM-dd`), required, not after today in UTC. */
  readonly ownershipStartDate: string;
  /**
   * A document of this vehicle (`OWNERSHIP_PROOF` or `VEHICLE_REGISTRATION`,
   * not rejected or archived); otherwise 400 `Document.NotUsable`.
   */
  readonly supportingDocumentId?: string | null;
}

interface TransferVehicleOwnershipFields {
  /**
   * `DateOnly` (`yyyy-MM-dd`), required: after the current ownership's start
   * date and not after today in UTC.
   */
  readonly transferDate: string;
  /** As for a claim: `OWNERSHIP_PROOF` or `VEHICLE_REGISTRATION` of this vehicle. */
  readonly supportingDocumentId?: string | null;
}

/**
 * `TransferOwnershipRequest` (`POST /api/vehicles/{id}/ownerships/transfers`):
 * the verified owner hands the vehicle to an existing, active user or
 * organization. Exactly the id matching `newOwnerType` is sent (the API
 * answers 400 `Party.TypeInvalid` otherwise). The current owner stays the
 * owner until a platform operator verifies the transfer.
 */
export type TransferVehicleOwnershipRequest =
  | (TransferVehicleOwnershipFields & {
      readonly newOwnerType: 'USER';
      readonly newOwnerUserId: string;
      readonly newOwnerOrganizationId?: null;
    })
  | (TransferVehicleOwnershipFields & {
      readonly newOwnerType: 'ORGANIZATION';
      readonly newOwnerOrganizationId: string;
      readonly newOwnerUserId?: null;
    });

/**
 * The `errorCode`s specific to the ownership endpoints (VehicleErrors and
 * the Vehicle / VehicleOwnership domain rules of FreightPlatformBE). The
 * shared vehicle codes (`Vehicle.NotFound`, `Vehicle.Forbidden`,
 * `Vehicle.PartyNotActive`, `Vehicle.Decommissioned`,
 * `Vehicle.ConcurrentModification`) apply too.
 */
export const VehicleOwnershipErrorCodes = {
  /** 404 `GET …/ownerships/current`: the vehicle has no verified owner yet. */
  NoVerifiedOwner: 'Ownership.NoVerifiedOwner',
  /** 404: no such ownership record on this vehicle. */
  NotFound: 'Ownership.NotFound',
  /** 400: the new owner is not an existing, active user or organization. */
  PartyNotFound: 'Party.NotFound',
  /** 400: `newOwnerType` is not USER / ORGANIZATION with exactly its id. */
  PartyTypeInvalid: 'Party.TypeInvalid',
  /** 400: the supporting document cannot be used. */
  DocumentNotUsable: 'Document.NotUsable',
  /** 400: page or pageSize out of range. */
  PagingInvalid: 'Paging.Invalid',
  /** 422: a claim while the vehicle already has a verified owner. */
  AlreadyVerified: 'Ownership.AlreadyVerified',
  /** 422: a claim or transfer while another one is pending verification. */
  ClaimPending: 'Ownership.ClaimPending',
  /** 422: a transfer of a vehicle without a verified owner. */
  NotVerified: 'Ownership.NotVerified',
  /** 422: a transfer to the current owner. */
  TransferToSameOwner: 'Ownership.TransferToSameOwner',
  /** 422: a transfer date on or before the current ownership's start date. */
  PeriodsOverlap: 'Ownership.PeriodsOverlap',
  /** 422: a start or transfer date after today (UTC). */
  StartInFuture: 'Ownership.StartInFuture',
  /** 422: withdrawing a record that is no longer pending. */
  NotPending: 'Ownership.NotPending',
} as const;

// ---- Operating agreements ----------------------------------------------------

/** `AgreementType` codes. Every type except `SERVICE_CONTRACT` is exclusive. */
export const VehicleAgreementTypes = [
  'OWNER_OPERATED',
  'LEASE',
  'AFFILIATION',
  'SERVICE_CONTRACT',
] as const;
export type VehicleAgreementType = (typeof VehicleAgreementTypes)[number];

/**
 * `AgreementStatus` codes, in lifecycle order. `DRAFT` → `PENDING_VERIFICATION`
 * → `ACTIVE` or `REJECTED`; `ACTIVE` → `EXPIRED` after its end date; a draft,
 * pending or active agreement can be `TERMINATED`.
 */
export const VehicleAgreementStatuses = [
  'DRAFT',
  'PENDING_VERIFICATION',
  'ACTIVE',
  'EXPIRED',
  'TERMINATED',
  'REJECTED',
] as const;
export type VehicleAgreementStatus = (typeof VehicleAgreementStatuses)[number];

/** `AgreementDto`. */
export interface VehicleAgreement {
  readonly id: string;
  readonly vehicleId: string;
  readonly ownerType: VehiclePartyType;
  readonly ownerUserId: string | null;
  readonly ownerOrganizationId: string | null;
  readonly operatorType: VehiclePartyType;
  readonly operatorUserId: string | null;
  readonly operatorOrganizationId: string | null;
  readonly agreementType: VehicleAgreementType;
  readonly exclusiveRights: boolean;
  /** `DateOnly`. */
  readonly startDate: string;
  /** `DateOnly`. */
  readonly endDate: string | null;
  /** The status as of today: an active agreement past its end date is `EXPIRED`. */
  readonly status: VehicleAgreementStatus;
  readonly agreementDocumentId: string | null;
  readonly submittedAt: string | null;
  readonly verifiedAt: string | null;
  readonly verifiedByUserId: string | null;
  readonly rejectionReason: string | null;
  readonly terminatedAt: string | null;
  readonly terminationReason: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
  /** Set in cross-vehicle listings only. */
  readonly vehicleCode: string | null;
  /** Set in cross-vehicle listings only. */
  readonly licensePlate: string | null;
  /**
   * Whether the **current caller** may terminate this agreement now, computed
   * by the API for each response (`AgreementDto.CanTerminate`). The only
   * source for offering the action: never derived from roles, statuses or
   * `Vehicle.permissions`. Informational: the terminate endpoint checks again.
   */
  readonly canTerminate: boolean;
}

/**
 * The `role` filter of `GET /api/vehicle-operating-agreements`: agreements the
 * caller (or an organization of theirs) granted as `OWNER` or holds as
 * `OPERATOR`. Any other value: 400 `Agreement.RoleInvalid`.
 */
export type VehicleAgreementRole = 'OWNER' | 'OPERATOR';

/**
 * `GET /api/vehicles/{id}/operating-agreements`: `status` filters on the
 * status as of today (any other code: 400 `Agreement.StatusInvalid`); paging
 * as `PageRequest` (page 1–100000, default 1; pageSize 1–100, default 20;
 * otherwise 400 `Paging.Invalid`). Newest first (start date, then created).
 * The managing party sees every agreement; an operator only its own.
 */
export interface VehicleAgreementListQuery {
  readonly status?: VehicleAgreementStatus;
  readonly page?: number;
  readonly pageSize?: number;
}

/**
 * `GET /api/vehicle-operating-agreements`: the agreements across vehicles that
 * the caller, or an organization where they hold `VEHICLES.AGREEMENT.READ`,
 * granted or holds (both roles when `role` is left out). Its items carry
 * `vehicleCode` and `licensePlate`. Same `status` and paging rules as
 * {@link VehicleAgreementListQuery}.
 */
export interface MyVehicleAgreementListQuery extends VehicleAgreementListQuery {
  readonly role?: VehicleAgreementRole;
}

interface CreateVehicleAgreementFields {
  /** `DateOnly` (`yyyy-MM-dd`), required: not before the owner's ownership started. */
  readonly startDate: string;
  /** `DateOnly`, not before `startDate`; none: open-ended. */
  readonly endDate?: string | null;
  /** An `OPERATING_AGREEMENT` document of this vehicle; otherwise 400 `Document.NotUsable`. */
  readonly agreementDocumentId?: string | null;
}

/**
 * `CreateOperatingAgreementRequest`
 * (`POST /api/vehicles/{id}/operating-agreements`): the vehicle's verified
 * owner grants an operating right, created as a `DRAFT`. The owner side is
 * never sent: the API takes the verified owner.
 *
 * - `OWNER_OPERATED`: no operator fields at all (the operator is the owner);
 *   they cannot be given here, not even as `null`.
 * - Any other type: `operatorType` with exactly its id, of an existing,
 *   active user or organization other than the owner (400
 *   `Party.TypeInvalid` / `Party.NotFound`, 422 `Agreement.OperatorInvalid`).
 */
export type CreateVehicleAgreementRequest =
  | (CreateVehicleAgreementFields & {
      readonly agreementType: 'OWNER_OPERATED';
      readonly operatorType?: never;
      readonly operatorUserId?: never;
      readonly operatorOrganizationId?: never;
    })
  | (CreateVehicleAgreementFields & {
      readonly agreementType: Exclude<VehicleAgreementType, 'OWNER_OPERATED'>;
      readonly operatorType: 'USER';
      readonly operatorUserId: string;
      readonly operatorOrganizationId?: null;
    })
  | (CreateVehicleAgreementFields & {
      readonly agreementType: Exclude<VehicleAgreementType, 'OWNER_OPERATED'>;
      readonly operatorType: 'ORGANIZATION';
      readonly operatorOrganizationId: string;
      readonly operatorUserId?: null;
    });

/** Most characters of a termination (or rejection) reason (`ReasonMaxLength`). */
export const VEHICLE_AGREEMENT_REASON_MAX_LENGTH = 500;

/**
 * `ReasonRequest` of `POST …/operating-agreements/{id}/terminate`: an optional
 * reason of at most {@link VEHICLE_AGREEMENT_REASON_MAX_LENGTH} characters.
 * The body itself is required: send `{}` without a reason.
 */
export interface TerminateVehicleAgreementRequest {
  readonly reason?: string | null;
}

/**
 * The `errorCode`s of the operating-agreement endpoints (VehicleErrors and the
 * Vehicle / VehicleOperatingAgreement domain rules of FreightPlatformBE),
 * with the party, document and paging codes they answer. The shared vehicle
 * codes (`Vehicle.NotFound`, `Vehicle.Forbidden`, `Vehicle.PartyNotActive`,
 * `Vehicle.Decommissioned`, `Vehicle.ConcurrentModification`) apply too.
 */
export const VehicleAgreementErrorCodes = {
  /** 400: not OWNER_OPERATED, LEASE, AFFILIATION or SERVICE_CONTRACT. */
  TypeInvalid: 'Agreement.TypeInvalid',
  /** 400: an unknown `status` filter. */
  StatusInvalid: 'Agreement.StatusInvalid',
  /** 400: a `role` filter other than OWNER or OPERATOR. */
  RoleInvalid: 'Agreement.RoleInvalid',
  /** 404: no such agreement on this vehicle. */
  NotFound: 'Agreement.NotFound',
  /** 400: `operatorType` is not USER / ORGANIZATION with exactly its id. */
  PartyTypeInvalid: 'Party.TypeInvalid',
  /** 400: the operator is not an existing, active user or organization. */
  PartyNotFound: 'Party.NotFound',
  /** 400: the agreement document cannot be used. */
  DocumentNotUsable: 'Document.NotUsable',
  /** 400: page or pageSize out of range. */
  PagingInvalid: 'Paging.Invalid',
  /** 422: the vehicle has no verified owner to grant the agreement. */
  OwnershipNotVerified: 'Agreement.OwnershipNotVerified',
  /** 422: OWNER_OPERATED not naming the owner, or another type naming it. */
  OperatorInvalid: 'Agreement.OperatorInvalid',
  /** 422: the end date is before the start date. */
  DatesInvalid: 'Agreement.DatesInvalid',
  /** 422: the start date is before the owner's ownership started. */
  StartsBeforeOwnership: 'Agreement.StartsBeforeOwnership',
  /** 422: submitting an agreement that is not a draft. */
  NotDraft: 'Agreement.NotDraft',
  /** 422: the agreement's end date has passed. */
  AlreadyEnded: 'Agreement.AlreadyEnded',
  /** 422: an active agreement grants incompatible rights for an overlapping period. */
  Conflict: 'Agreement.Conflict',
  /** 422: verifying or rejecting an agreement that is not pending. */
  NotPending: 'Agreement.NotPending',
  /** 422: the verified owner is no longer the party that granted it. */
  OwnerChanged: 'Agreement.OwnerChanged',
  /** 422: terminating an agreement that is not a draft, pending or active. */
  NotTerminable: 'Agreement.NotTerminable',
  /** 422: a reason longer than 500 characters (or a missing rejection reason). */
  ReasonInvalid: 'Agreement.ReasonInvalid',
} as const;

// ---- Platform verification -----------------------------------------------------

/**
 * `PendingVerificationDto<T>` of the platform review endpoints
 * (`GET /api/platform/vehicle-verifications/…`): one record for review, with
 * the vehicle it belongs to. Queue entries are pending; the agreement review
 * detail returns the agreement in its current status. Its `item` carries no
 * vehicle code or plate of its own: they are these.
 */
export interface PendingVehicleVerification<T> {
  readonly vehicleId: string;
  readonly vehicleCode: string;
  readonly licensePlate: string;
  readonly item: T;
}

/**
 * `AgreementReviewDto` of the platform agreement review endpoints (the queue
 * `GET …/operating-agreements` and the review detail `GET …/vehicles/{id}/
 * operating-agreements/{agreementId}`): the agreement with its vehicle, and
 * whether the **signed-in reviewer** may verify or reject it.
 *
 * `canReview` is false when the reviewer created the agreement or is (or
 * belongs to an organization that is) one of its parties. It says nothing
 * about the status: review is offered only when `item.status` is
 * `PENDING_VERIFICATION` as well. Informational only: verify and reject check
 * everything again. Admin-only: portal agreement DTOs carry no such field.
 */
export interface VehicleAgreementReview extends PendingVehicleVerification<VehicleAgreement> {
  readonly canReview: boolean;
}

/**
 * Paging of the review queues, as `PageRequest`: page 1–100000 (default 1),
 * pageSize 1–100 (default 20); otherwise 400 `Paging.Invalid`.
 */
export interface VehicleVerificationQueueQuery {
  readonly page?: number;
  readonly pageSize?: number;
}

/**
 * `ReasonRequest` of `POST /api/platform/vehicle-verifications/…/reject`. The
 * reason is required: blank, or longer than
 * {@link VEHICLE_AGREEMENT_REASON_MAX_LENGTH} characters once whitespace is
 * collapsed, is 400 `Verification.ReasonRequired`; over 500 characters as sent
 * is refused earlier by model validation (400 on `Reason`).
 */
export interface RejectVehicleAgreementRequest {
  readonly reason: string;
}

/**
 * The `errorCode`s of the platform review endpoints of FreightPlatformBE
 * (`VehicleVerificationsController`), besides the vehicle and agreement codes
 * (`Vehicle.NotFound`, `Agreement.NotFound`, `Vehicle.Decommissioned`,
 * `Agreement.NotPending`, `Agreement.OwnerChanged`, `Agreement.AlreadyEnded`,
 * `Agreement.Conflict`, `Agreement.ReasonInvalid`,
 * `Vehicle.ConcurrentModification`). A caller without the global
 * `PLATFORM_ADMIN` role gets a 403 without an `errorCode`.
 */
export const VehicleVerificationErrorCodes = {
  /** 403: the reviewer created the record, or is (or belongs to) a party of it. */
  SelfVerification: 'Verification.SelfVerification',
  /** 400: a rejection without a reason, or with one over 500 characters. */
  ReasonRequired: 'Verification.ReasonRequired',
} as const;

// ---- Inspections -------------------------------------------------------------

/** `InspectionStatus` codes: the inspection's result. */
export type VehicleInspectionResult = 'PASSED' | 'FAILED';

/** `InspectionVerificationStatus` codes. */
export type VehicleInspectionVerificationStatus =
  'DRAFT' | 'PENDING_VERIFICATION' | 'APPROVED' | 'REJECTED';

/** `InspectionDto`. */
export interface VehicleInspection {
  readonly id: string;
  readonly vehicleId: string;
  readonly inspectionNumber: string;
  readonly inspectionCenter: string | null;
  readonly inspectedAt: string;
  readonly validFrom: string | null;
  readonly expiresAt: string | null;
  readonly status: VehicleInspectionResult;
  readonly documentId: string | null;
  readonly verificationStatus: VehicleInspectionVerificationStatus;
  /** Approved, passed and within its validity now. */
  readonly isCurrentlyValid: boolean;
  readonly submittedAt: string | null;
  readonly verifiedAt: string | null;
  readonly verifiedByUserId: string | null;
  readonly rejectionReason: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

/** `CurrentInspectionDto`: the latest approved inspection. */
export interface CurrentVehicleInspection {
  readonly inspection: VehicleInspection;
  readonly isValid: boolean;
  /** Whole days until expiry when valid; null otherwise. */
  readonly daysUntilExpiry: number | null;
}

// ---- Documents -------------------------------------------------------------

/** `VehicleDocumentType` codes. */
export type VehicleDocumentType =
  | 'VEHICLE_REGISTRATION'
  | 'VEHICLE_INSURANCE'
  | 'OWNERSHIP_PROOF'
  | 'OPERATING_AGREEMENT'
  | 'INSPECTION_CERTIFICATE'
  | 'OTHER';

/** `VehicleDocumentStatus` codes. No file storage exists yet: documents stay `PENDING_UPLOAD`. */
export type VehicleDocumentStatus =
  | 'PENDING_UPLOAD'
  | 'UPLOADED'
  | 'PENDING_VERIFICATION'
  | 'VERIFIED'
  | 'REJECTED'
  | 'ARCHIVED';

/** `VehicleDocumentDto`: document metadata only. */
export interface VehicleDocument {
  readonly id: string;
  readonly vehicleId: string;
  readonly documentType: VehicleDocumentType;
  readonly originalFileName: string;
  readonly contentType: string;
  /** Bytes. */
  readonly fileSize: number;
  /** `DateOnly`. */
  readonly issuedAt: string | null;
  /** `DateOnly`. */
  readonly expiresAt: string | null;
  readonly status: VehicleDocumentStatus;
  readonly uploadedByUserId: string;
  readonly uploadedAt: string | null;
  readonly verifiedAt: string | null;
  readonly verifiedByUserId: string | null;
  readonly rejectionReason: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
}

// ---- Eligibility -------------------------------------------------------------

/** `VehicleEligibilityOutcomes`. */
export type VehicleEligibilityOutcome =
  'ELIGIBLE' | 'INELIGIBLE' | 'NEEDS_REVIEW';

/** `VehicleEligibilityReason`. */
export interface VehicleEligibilityReason {
  /** A stable reason code such as `INSPECTION_EXPIRED`; the set may grow. */
  readonly code: string;
  /** `BLOCKING` makes the vehicle ineligible; `REVIEW` needs a review. */
  readonly severity: 'BLOCKING' | 'REVIEW';
  /** Free text from the API; display the code's own label instead. */
  readonly message: string;
}

/** `VehicleEligibilityResult`. */
export interface VehicleEligibilityResult {
  readonly vehicleId: string;
  readonly outcome: VehicleEligibilityOutcome;
  /** Every reason found; empty when eligible. */
  readonly reasons: readonly VehicleEligibilityReason[];
  readonly evaluatedAt: string;
}
