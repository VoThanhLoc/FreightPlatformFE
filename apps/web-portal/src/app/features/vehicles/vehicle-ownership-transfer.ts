import { ApiErrorDescription } from '@freight-platform/api';
import {
  TransferVehicleOwnershipRequest,
  Vehicle,
  VehicleOwnership,
  VehicleOwnershipErrorCodes,
  VehiclePartyType,
  VehiclePermissions,
} from '@freight-platform/models';
import { vehicleAllows } from '@freight-platform/permissions';
import { ownershipChangeOutcomeUnknown } from './vehicle-ownership-claim';
import { isDate } from './vehicle-registration';

/*
 * Requesting an ownership transfer
 * (`POST /api/vehicles/{vehicleId}/ownerships/transfers`; 201 with the
 * TRANSFER record, PENDING_VERIFICATION), to the rules of FreightPlatformBE
 * (read at commit c0ef0dc), in order:
 * - model binding of `TransferOwnershipRequest` (400 with `errors`);
 * - `VehicleInput.ParseParty`: 400 `Party.TypeInvalid` (not USER /
 *   ORGANIZATION with exactly its non-empty id), before the vehicle is read;
 * - `VehicleAccess.RequireManagerChange`: 404 `Vehicle.NotFound`, 403
 *   `Vehicle.Forbidden`, 422 `Vehicle.PartyNotActive`;
 * - 400 `Party.NotFound` (the new owner does not exist or is not active), 400
 *   `Document.NotUsable` (only with a document);
 * - `Vehicle.RequestOwnershipTransfer`: 422 `Vehicle.Decommissioned`,
 *   `Ownership.NotVerified`, `Ownership.ClaimPending`,
 *   `Ownership.TransferToSameOwner`, `Ownership.PeriodsOverlap` (on or before
 *   the current ownership's start date), `Ownership.StartInFuture` (after
 *   today in UTC);
 * - the save: 409 `Vehicle.ConcurrentModification`.
 * The current owner stays the owner (and the vehicle VERIFIED) until a
 * platform operator verifies the transfer.
 */

/**
 * Whether this answer of `GET /api/vehicles/{id}` lets the caller request a
 * transfer: `VEHICLES.OWNERSHIP.MANAGE` in its `permissions`, a vehicle that
 * is not decommissioned (ACTIVE or INACTIVE), and `ownershipStatus` VERIFIED.
 * VERIFIED alone never says no transfer is pending (a pending transfer leaves
 * it VERIFIED): the ownership panel checks the history for that. Never from
 * the relation or a role. The API still decides on every request.
 */
export function vehicleOwnershipTransferAllowed(
  vehicle: Vehicle | null,
): boolean {
  return (
    !!vehicle &&
    (vehicle.status === 'ACTIVE' || vehicle.status === 'INACTIVE') &&
    vehicle.ownershipStatus === 'VERIFIED' &&
    vehicleAllows(vehicle, VehiclePermissions.OwnershipManage)
  );
}

/** A GUID as the API reads it (`D` format), not the empty one. */
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMPTY_GUID = '00000000-0000-0000-0000-000000000000';

export const OWNERSHIP_TRANSFER_MESSAGES = {
  ownerRequired: {
    USER: 'Vui lòng nhập mã người dùng của chủ sở hữu mới.',
    ORGANIZATION: 'Vui lòng nhập mã tổ chức của chủ sở hữu mới.',
  },
  ownerInvalid:
    'Mã không hợp lệ. Mã có dạng xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx.',
  ownerSame: 'Chủ sở hữu mới trùng với chủ sở hữu hiện tại.',
  dateRequired: 'Vui lòng chọn ngày chuyển nhượng.',
  dateInvalid: 'Ngày không hợp lệ.',
  dateTooEarly:
    'Ngày chuyển nhượng phải sau ngày bắt đầu sở hữu của chủ sở hữu hiện tại.',
  dateFuture: 'Ngày chuyển nhượng không được ở tương lai (theo giờ UTC).',
} as const;

/** The day after a `yyyy-MM-dd` date, as `yyyy-MM-dd` (calendar only). */
export function nextDate(date: string): string {
  const day = new Date(`${date}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() + 1);
  return day.toISOString().slice(0, 10);
}

/**
 * The dates the API accepts: from the day after the current ownership's start
 * date (`PeriodsOverlap` otherwise) to today in UTC (`StartInFuture`).
 */
export function transferDateRange(
  currentStartDate: string,
  today: string,
): { readonly min: string; readonly max: string } {
  return { min: nextDate(currentStartDate), max: today };
}

/** The transfer date's error, if any, within `transferDateRange`. */
export function validateOwnershipTransferDate(
  value: string,
  range: { readonly min: string; readonly max: string },
): string | null {
  if (!value.trim()) {
    return OWNERSHIP_TRANSFER_MESSAGES.dateRequired;
  }
  if (!isDate(value)) {
    return OWNERSHIP_TRANSFER_MESSAGES.dateInvalid;
  }
  if (value < range.min) {
    return OWNERSHIP_TRANSFER_MESSAGES.dateTooEarly;
  }
  if (value > range.max) {
    return OWNERSHIP_TRANSFER_MESSAGES.dateFuture;
  }
  return null;
}

/**
 * The new owner's id error, if any: required, a GUID (not the empty one, which
 * the API refuses as `Party.TypeInvalid`), and not the current owner when the
 * current owner is known (same type and id). Whether the party exists and is
 * active only the API knows (`Party.NotFound`).
 */
export function validateOwnershipTransferOwner(
  type: VehiclePartyType,
  id: string,
  current: VehicleOwnership | null,
): string | null {
  const value = id.trim();
  if (!value) {
    return OWNERSHIP_TRANSFER_MESSAGES.ownerRequired[type];
  }
  if (!GUID.test(value) || value === EMPTY_GUID) {
    return OWNERSHIP_TRANSFER_MESSAGES.ownerInvalid;
  }
  const currentId =
    current?.ownerType === 'USER'
      ? current.ownerUserId
      : current?.ownerType === 'ORGANIZATION'
        ? current.ownerOrganizationId
        : null;
  if (
    current &&
    current.ownerType === type &&
    currentId &&
    currentId.toLowerCase() === value.toLowerCase()
  ) {
    return OWNERSHIP_TRANSFER_MESSAGES.ownerSame;
  }
  return null;
}

/**
 * The request for valid values: exactly the id of the chosen type, the other
 * one null, and no document (none can be chosen yet). The date stays the
 * `yyyy-MM-dd` string it is (a DateOnly, never a timestamp).
 */
export function toTransferOwnershipRequest(
  type: VehiclePartyType,
  id: string,
  transferDate: string,
): TransferVehicleOwnershipRequest {
  const ownerId = id.trim();
  return type === 'USER'
    ? {
        newOwnerType: 'USER',
        newOwnerUserId: ownerId,
        newOwnerOrganizationId: null,
        transferDate,
        supportingDocumentId: null,
      }
    : {
        newOwnerType: 'ORGANIZATION',
        newOwnerUserId: null,
        newOwnerOrganizationId: ownerId,
        transferDate,
        supportingDocumentId: null,
      };
}

/** Messages of the `errorCode`s the transfer request returns. */
export const VEHICLE_OWNERSHIP_TRANSFER_ERROR_MESSAGES: Readonly<
  Record<string, string>
> = {
  'Vehicle.NotFound':
    'Phương tiện không tồn tại hoặc bạn không có quyền truy cập.',
  'Vehicle.Forbidden':
    'Bạn không có quyền chuyển nhượng quyền sở hữu phương tiện này. Yêu cầu chưa được tạo.',
  'Vehicle.PartyNotActive':
    'Bên quản lý phương tiện hiện không hoạt động nên không thể yêu cầu chuyển nhượng.',
  'Vehicle.Decommissioned':
    'Phương tiện đã được thanh lý nên không thể yêu cầu chuyển nhượng.',
  'Vehicle.ConcurrentModification':
    'Phương tiện vừa được thay đổi bởi một thao tác khác. Thông tin đã được tải lại; vui lòng kiểm tra trước khi thử lại.',
  [VehicleOwnershipErrorCodes.PartyTypeInvalid]:
    'Loại chủ sở hữu mới và mã không khớp nhau.',
  [VehicleOwnershipErrorCodes.PartyNotFound]:
    'Không có người dùng hoặc tổ chức đang hoạt động nào với mã này.',
  [VehicleOwnershipErrorCodes.DocumentNotUsable]:
    'Giấy tờ chứng minh không dùng được cho yêu cầu này.',
  [VehicleOwnershipErrorCodes.NotVerified]:
    'Phương tiện chưa có chủ sở hữu được xác minh nên không thể chuyển nhượng. Yêu cầu chưa được tạo.',
  [VehicleOwnershipErrorCodes.ClaimPending]:
    'Phương tiện đã có một yêu cầu sở hữu hoặc chuyển nhượng đang chờ xác minh. Yêu cầu mới chưa được tạo.',
  [VehicleOwnershipErrorCodes.TransferToSameOwner]:
    OWNERSHIP_TRANSFER_MESSAGES.ownerSame,
  [VehicleOwnershipErrorCodes.PeriodsOverlap]:
    OWNERSHIP_TRANSFER_MESSAGES.dateTooEarly,
  [VehicleOwnershipErrorCodes.StartInFuture]:
    OWNERSHIP_TRANSFER_MESSAGES.dateFuture,
};

/** The form field a refusal belongs to (fixed there, then sent again). */
export const OWNERSHIP_TRANSFER_ERROR_FIELDS: Readonly<
  Record<string, 'owner' | 'date'>
> = {
  [VehicleOwnershipErrorCodes.PartyTypeInvalid]: 'owner',
  [VehicleOwnershipErrorCodes.PartyNotFound]: 'owner',
  [VehicleOwnershipErrorCodes.TransferToSameOwner]: 'owner',
  [VehicleOwnershipErrorCodes.PeriodsOverlap]: 'date',
  [VehicleOwnershipErrorCodes.StartInFuture]: 'date',
};

/**
 * Whether a failed transfer request may have been created anyway: a network
 * failure or a 5xx of the request itself (see `ownershipChangeOutcomeUnknown`).
 */
export function ownershipTransferOutcomeUnknown(
  failure: ApiErrorDescription,
): boolean {
  return ownershipChangeOutcomeUnknown(
    failure,
    /\/api\/vehicles\/[^/]+\/ownerships\/transfers$/,
  );
}
