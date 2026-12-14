import { ApiErrorDescription } from '@freight-platform/api';
import {
  Vehicle,
  VehicleOwnership,
  VehicleOwnershipErrorCodes,
  VehiclePermissions,
} from '@freight-platform/models';
import { vehicleAllows } from '@freight-platform/permissions';
import {
  formatVehicleDate,
  VEHICLE_OWNERSHIP_CLAIM_TYPE_LABELS,
  vehicleLabelOf,
} from './vehicle-labels';
import { ownershipChangeOutcomeUnknown } from './vehicle-ownership-claim';

/*
 * Withdrawing a pending ownership record
 * (`POST /api/vehicles/{vehicleId}/ownerships/{ownershipId}/withdraw`, no
 * body; 200 with the record, now `CANCELLED`), to the rules of
 * FreightPlatformBE (read at commit c0ef0dc), in order:
 * - `VehicleAccess.RequireManagerChange`: 404 `Vehicle.NotFound` (no such
 *   vehicle or no relation), 403 `Vehicle.Forbidden` (the managing party
 *   without `VEHICLES.OWNERSHIP.MANAGE`, or an operator), 422
 *   `Vehicle.PartyNotActive`;
 * - `OwnershipHandler.WithdrawAsync`: 404 `Ownership.NotFound` (no such record
 *   on this vehicle);
 * - `Vehicle.WithdrawOwnershipClaim`: 422 `Vehicle.Decommissioned`, then 422
 *   `Ownership.NotPending` (VERIFIED, REJECTED, CANCELLED or ENDED);
 * - the save: 409 `Vehicle.ConcurrentModification`.
 * Any user of the managing party with the permission may withdraw it, not only
 * the one who filed it; a REGISTRATION claim or a TRANSFER alike.
 */

/**
 * Whether this answer of `GET /api/vehicles/{id}` lets the caller withdraw a
 * pending ownership record: `VEHICLES.OWNERSHIP.MANAGE` in its `permissions`
 * and a vehicle that is not decommissioned (ACTIVE or INACTIVE; nothing for an
 * unknown status). Not from `ownershipStatus`: a pending transfer leaves it
 * VERIFIED. Never from the relation, a role or who filed the record. The API
 * still decides on every request.
 */
export function vehicleOwnershipWithdrawAllowed(
  vehicle: Vehicle | null,
): boolean {
  return (
    !!vehicle &&
    (vehicle.status === 'ACTIVE' || vehicle.status === 'INACTIVE') &&
    vehicleAllows(vehicle, VehiclePermissions.OwnershipManage)
  );
}

/** Messages of the `errorCode`s the withdrawal returns. */
export const VEHICLE_OWNERSHIP_WITHDRAW_ERROR_MESSAGES: Readonly<
  Record<string, string>
> = {
  'Vehicle.NotFound':
    'Phương tiện không tồn tại hoặc bạn không có quyền truy cập.',
  'Vehicle.Forbidden':
    'Bạn không có quyền thu hồi yêu cầu sở hữu của phương tiện này. Yêu cầu chưa được thu hồi.',
  'Vehicle.PartyNotActive':
    'Bên quản lý phương tiện hiện không hoạt động nên không thể thu hồi yêu cầu sở hữu.',
  'Vehicle.Decommissioned':
    'Phương tiện đã được thanh lý nên không thể thu hồi yêu cầu sở hữu.',
  'Vehicle.ConcurrentModification':
    'Phương tiện vừa được thay đổi bởi một thao tác khác. Thông tin đã được tải lại; vui lòng kiểm tra trước khi thử lại.',
  [VehicleOwnershipErrorCodes.NotFound]:
    'Không tìm thấy bản ghi sở hữu này. Thông tin sở hữu đã được tải lại.',
  [VehicleOwnershipErrorCodes.NotPending]:
    'Yêu cầu này không còn chờ xác minh nên không thể thu hồi. Thông tin sở hữu đã được tải lại.',
};

/**
 * Whether a failed withdrawal may have been applied anyway: a network failure
 * or a 5xx of the withdrawal itself (see `ownershipChangeOutcomeUnknown`).
 */
export function ownershipWithdrawOutcomeUnknown(
  failure: ApiErrorDescription,
): boolean {
  return ownershipChangeOutcomeUnknown(
    failure,
    /\/api\/vehicles\/[^/]+\/ownerships\/[^/]+\/withdraw$/,
  );
}

/**
 * The record named in the confirmation: its type, start date and id, all from
 * the API (it returns no owner names).
 */
export function ownershipWithdrawSummary(ownership: VehicleOwnership): string {
  const type = vehicleLabelOf(
    VEHICLE_OWNERSHIP_CLAIM_TYPE_LABELS,
    ownership.claimType,
  );
  return `Yêu cầu ${type.toLowerCase()} từ ngày ${formatVehicleDate(
    ownership.ownershipStartDate,
  )} (mã ${ownership.id}) sẽ chuyển sang trạng thái Đã hủy và vẫn được giữ trong lịch sử sở hữu.`;
}
