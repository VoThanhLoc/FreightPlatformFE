import { HttpErrorResponse } from '@angular/common/http';
import {
  ApiErrorDescription,
  SessionUnavailableError,
} from '@freight-platform/api';
import {
  ClaimVehicleOwnershipRequest,
  Vehicle,
  VehicleOwnership,
  VehicleOwnershipErrorCodes,
  VehiclePermissions,
} from '@freight-platform/models';
import { vehicleAllows } from '@freight-platform/permissions';
import { isDate } from './vehicle-registration';

/*
 * Filing an ownership claim (`POST /api/vehicles/{id}/ownerships`), to the
 * rules of FreightPlatformBE (read at commit c0ef0dc):
 * - `ClaimOwnershipRequest`: `[Required] DateOnly? OwnershipStartDate`,
 *   `Guid? SupportingDocumentId` (optional; null and absent are the same);
 * - `OwnershipHandler.ClaimAsync`: 404 `Vehicle.NotFound` (no such vehicle or
 *   no relation), 403 `Vehicle.Forbidden` (the managing party without
 *   `VEHICLES.OWNERSHIP.MANAGE`, or an operator), 422
 *   `Vehicle.PartyNotActive`, 400 `Document.NotUsable` (only with a document);
 * - `Vehicle.ClaimOwnership`, in order: 422 `Vehicle.Decommissioned`,
 *   `Ownership.AlreadyVerified`, `Ownership.ClaimPending`,
 *   `Ownership.StartInFuture` (after today in UTC); no lower bound;
 * - the save: 409 `Vehicle.ConcurrentModification`.
 * The claimant is always the vehicle's managing party: it cannot be chosen.
 */

/**
 * Whether this answer of `GET /api/vehicles/{id}` lets the caller file a
 * claim: `VEHICLES.OWNERSHIP.MANAGE` in its `permissions`, a vehicle that is
 * not decommissioned (ACTIVE or INACTIVE; nothing for an unknown status), and
 * `ownershipStatus` NOT_VERIFIED, which the API computes as "no verified owner
 * and no pending claim", the claim's own preconditions. Never from the
 * relation or a role. The API still decides on every request.
 */
export function vehicleOwnershipClaimAllowed(vehicle: Vehicle | null): boolean {
  return (
    !!vehicle &&
    (vehicle.status === 'ACTIVE' || vehicle.status === 'INACTIVE') &&
    vehicle.ownershipStatus === 'NOT_VERIFIED' &&
    vehicleAllows(vehicle, VehiclePermissions.OwnershipManage)
  );
}

export const OWNERSHIP_CLAIM_MESSAGES = {
  dateRequired: 'Vui lòng chọn ngày bắt đầu sở hữu.',
  dateInvalid: 'Ngày không hợp lệ.',
  dateFuture: 'Ngày bắt đầu sở hữu không được ở tương lai (theo giờ UTC).',
} as const;

/**
 * The start date's error, if any: required, a real `yyyy-MM-dd` date, not
 * after `today` (UTC, as the API compares it). Any past date is accepted.
 */
export function validateOwnershipClaimDate(
  value: string,
  today: string,
): string | null {
  if (!value) {
    return OWNERSHIP_CLAIM_MESSAGES.dateRequired;
  }
  if (!isDate(value)) {
    return OWNERSHIP_CLAIM_MESSAGES.dateInvalid;
  }
  return value > today ? OWNERSHIP_CLAIM_MESSAGES.dateFuture : null;
}

/** The request for a valid date: no document can be chosen yet. */
export function toClaimOwnershipRequest(
  ownershipStartDate: string,
): ClaimVehicleOwnershipRequest {
  return { ownershipStartDate, supportingDocumentId: null };
}

/** Messages of the `errorCode`s `POST /api/vehicles/{id}/ownerships` returns. */
export const VEHICLE_OWNERSHIP_CLAIM_ERROR_MESSAGES: Readonly<
  Record<string, string>
> = {
  'Vehicle.NotFound':
    'Phương tiện không tồn tại hoặc bạn không có quyền truy cập.',
  'Vehicle.Forbidden':
    'Bạn không có quyền tạo yêu cầu xác nhận quyền sở hữu cho phương tiện này. Yêu cầu chưa được tạo.',
  'Vehicle.PartyNotActive':
    'Bên quản lý phương tiện hiện không hoạt động nên không thể tạo yêu cầu xác nhận quyền sở hữu.',
  'Vehicle.Decommissioned':
    'Phương tiện đã được thanh lý nên không thể tạo yêu cầu xác nhận quyền sở hữu.',
  'Vehicle.ConcurrentModification':
    'Phương tiện vừa được thay đổi bởi một thao tác khác. Thông tin đã được tải lại; vui lòng kiểm tra trước khi thử lại.',
  [VehicleOwnershipErrorCodes.AlreadyVerified]:
    'Phương tiện đã có chủ sở hữu được xác minh; quyền sở hữu chỉ thay đổi được bằng chuyển nhượng. Yêu cầu chưa được tạo.',
  [VehicleOwnershipErrorCodes.ClaimPending]:
    'Phương tiện đã có một yêu cầu xác nhận quyền sở hữu đang chờ xác minh. Yêu cầu mới chưa được tạo.',
  [VehicleOwnershipErrorCodes.StartInFuture]:
    OWNERSHIP_CLAIM_MESSAGES.dateFuture,
  [VehicleOwnershipErrorCodes.DocumentNotUsable]:
    'Giấy tờ chứng minh không dùng được cho yêu cầu này.',
};

/** How a claim the API answered (or may have) ended, for the detail page. */
export type VehicleOwnershipClaimOutcome =
  | { readonly kind: 'created'; readonly ownership: VehicleOwnership }
  /** The API refused it (403, 409, 422): nothing was created. */
  | {
      readonly kind: 'rejected';
      readonly message: string;
      readonly traceId: string | null;
    }
  /** No answer says whether it was created: never resent. */
  | { readonly kind: 'unknown'; readonly traceId: string | null }
  /** 404: the vehicle is gone (or no longer related to the caller). */
  | { readonly kind: 'not-found' };

/** What the detail page shows in the ownership section after a claim. */
export type VehicleOwnershipClaimNotice = Exclude<
  VehicleOwnershipClaimOutcome,
  { readonly kind: 'not-found' }
>;

/**
 * Whether a failed claim may have been created anyway: a network failure or
 * 5xx of the claim request itself. A session that could not be renewed before
 * sending (`SessionUnavailableError`) or a 5xx of another request (the
 * refresh) means it was never sent.
 */
export function ownershipClaimOutcomeUnknown(
  failure: ApiErrorDescription,
): boolean {
  if (failure.kind !== 'unavailable') {
    return false;
  }
  const cause = failure.cause;
  if (cause instanceof SessionUnavailableError) {
    return false;
  }
  if (cause instanceof HttpErrorResponse && cause.url) {
    const path = new URL(cause.url, 'http://origin').pathname;
    return /\/api\/vehicles\/[^/]+\/ownerships$/.test(path);
  }
  return true;
}
