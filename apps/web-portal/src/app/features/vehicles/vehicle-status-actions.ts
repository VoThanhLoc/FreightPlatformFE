import { HttpErrorResponse } from '@angular/common/http';
import {
  ApiErrorDescription,
  SessionUnavailableError,
} from '@freight-platform/api';
import {
  Vehicle,
  VehiclePermissions,
  VehicleStatus,
} from '@freight-platform/models';
import { vehicleAllows } from '@freight-platform/permissions';
import { VEHICLE_STATUS_LABELS } from './vehicle-labels';

/** A status change the caller may ask for, with the texts to confirm it. */
export interface VehicleStatusAction {
  readonly target: VehicleStatus;
  /** Button label on the detail page. */
  readonly label: string;
  readonly icon: string;
  /** Dialog heading. */
  readonly heading: string;
  /** What the change does, shown in the dialog. */
  readonly effect: string;
  readonly confirmLabel: string;
  /** Final or destructive: shown as a danger action. */
  readonly danger: boolean;
}

const DEACTIVATE: VehicleStatusAction = {
  target: 'INACTIVE',
  label: 'Ngừng hoạt động',
  icon: 'pi pi-pause-circle',
  heading: 'Ngừng hoạt động phương tiện?',
  effect:
    'Phương tiện sẽ chuyển sang trạng thái ngừng hoạt động. Bạn có thể kích hoạt lại phương tiện sau.',
  confirmLabel: 'Ngừng hoạt động',
  danger: false,
};

const ACTIVATE: VehicleStatusAction = {
  target: 'ACTIVE',
  label: 'Kích hoạt lại',
  icon: 'pi pi-play-circle',
  heading: 'Kích hoạt lại phương tiện?',
  effect: 'Phương tiện sẽ trở lại trạng thái đang hoạt động.',
  confirmLabel: 'Kích hoạt lại',
  danger: false,
};

const DECOMMISSION: VehicleStatusAction = {
  target: 'DECOMMISSIONED',
  label: 'Thanh lý phương tiện',
  icon: 'pi pi-ban',
  heading: 'Thanh lý phương tiện?',
  effect:
    'Thao tác này là vĩnh viễn và không thể hoàn tác: phương tiện sẽ không thể chỉnh sửa, kích hoạt lại hay đổi trạng thái nữa. ' +
    'Yêu cầu xác minh sở hữu đang chờ (nếu có) sẽ bị hủy và các thỏa thuận khai thác chưa kết thúc sẽ bị chấm dứt. ' +
    'Lịch sử sở hữu và kiểm định vẫn được giữ lại.',
  confirmLabel: 'Thanh lý vĩnh viễn',
  danger: true,
};

/**
 * The status changes the API accepts from the vehicle's current status
 * (`Vehicle.ChangeStatus` of FreightPlatformBE) and that this answer's own
 * `permissions` allow: ACTIVE ⇄ INACTIVE with `VEHICLES.VEHICLE.MANAGE`;
 * DECOMMISSIONED, which is final, from either with `VEHICLES.OWNERSHIP.MANAGE`
 * (the API asks for that one, not VEHICLE.MANAGE). Never from the relation or
 * a role; nothing for a decommissioned vehicle or an unknown status. The API
 * still decides on every request.
 */
export function vehicleStatusActions(
  vehicle: Vehicle,
): readonly VehicleStatusAction[] {
  const actions: VehicleStatusAction[] = [];
  if (vehicle.status !== 'ACTIVE' && vehicle.status !== 'INACTIVE') {
    return actions;
  }
  if (vehicleAllows(vehicle, VehiclePermissions.VehicleManage)) {
    actions.push(vehicle.status === 'ACTIVE' ? DEACTIVATE : ACTIVATE);
  }
  if (vehicleAllows(vehicle, VehiclePermissions.OwnershipManage)) {
    actions.push(DECOMMISSION);
  }
  return actions;
}

/** "Current → target" for the dialog. */
export function vehicleStatusChangeSummary(
  from: VehicleStatus,
  to: VehicleStatus,
): string {
  const label = (status: VehicleStatus) =>
    VEHICLE_STATUS_LABELS[status] ?? status;
  return `Trạng thái hiện tại: ${label(from)}. Trạng thái mới: ${label(to)}.`;
}

/** Messages of the `errorCode`s `POST /api/vehicles/{id}/status` returns. */
export const VEHICLE_STATUS_ERROR_MESSAGES: Readonly<Record<string, string>> = {
  'Vehicle.StatusInvalid': 'Trạng thái phương tiện không hợp lệ.',
  'Vehicle.Forbidden':
    'Bạn không có quyền đổi trạng thái phương tiện này. Trạng thái chưa được thay đổi.',
  'Vehicle.NotFound':
    'Phương tiện không tồn tại hoặc bạn không có quyền truy cập.',
  'Vehicle.PartyNotActive':
    'Bên quản lý phương tiện hiện không hoạt động nên không thể đổi trạng thái phương tiện.',
  'Vehicle.Decommissioned':
    'Phương tiện đã được thanh lý nên không thể đổi trạng thái nữa.',
  'Vehicle.StatusUnchanged':
    'Phương tiện đã ở trạng thái này. Thông tin phương tiện đã được tải lại.',
  'Vehicle.ConcurrentModification':
    'Phương tiện vừa được thay đổi bởi một thao tác khác. Thông tin phương tiện đã được tải lại; vui lòng kiểm tra trước khi thử lại.',
};

/**
 * Whether a failed status change may have been applied anyway: the request
 * reached the server (or may have) and no answer says what happened, i.e. a
 * network failure or 5xx of the status request itself. Then it is never sent
 * again; only reloading the vehicle tells. A session that could not be renewed
 * before sending (`SessionUnavailableError`) or a 5xx of another request (the
 * refresh) means it was never sent.
 */
export function vehicleStatusOutcomeUnknown(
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
    return /\/api\/vehicles\/[^/]+\/status$/.test(path);
  }
  return true;
}
