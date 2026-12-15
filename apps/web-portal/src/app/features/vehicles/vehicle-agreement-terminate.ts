import { ApiErrorDescription } from '@freight-platform/api';
import {
  TerminateVehicleAgreementRequest,
  VEHICLE_AGREEMENT_REASON_MAX_LENGTH,
  VehicleAgreement,
  VehicleAgreementErrorCodes as E,
} from '@freight-platform/models';
import {
  OPEN_ENDED,
  summarizeVehicleAgreement,
} from './vehicle-agreement-fields';
import { formatVehicleDate } from './vehicle-labels';
import { ownershipChangeOutcomeUnknown } from './vehicle-ownership-claim';

/** Shown under the reason when it is too long or the API refused it. */
export const VEHICLE_AGREEMENT_TERMINATE_REASON_MESSAGE = `Lý do chấm dứt tối đa ${VEHICLE_AGREEMENT_REASON_MAX_LENGTH} ký tự và không được chứa ký tự điều khiển.`;

/**
 * Messages for the `errorCode`s of `POST …/operating-agreements/{id}/terminate`
 * (AgreementHandler.TerminateAsync and Vehicle.TerminateOperatingAgreement of
 * FreightPlatformBE). Every one of them means nothing changed.
 */
export const VEHICLE_AGREEMENT_TERMINATE_ERROR_MESSAGES: Readonly<
  Record<string, string>
> = {
  'Vehicle.NotFound':
    'Phương tiện không tồn tại hoặc bạn không còn quyền truy cập.',
  'Vehicle.Forbidden':
    'Bạn không có quyền chấm dứt hợp đồng này. Hợp đồng chưa bị chấm dứt.',
  'Vehicle.PartyNotActive':
    'Bên mà bạn đại diện hiện không hoạt động nên chưa thể chấm dứt hợp đồng.',
  'Vehicle.Decommissioned':
    'Phương tiện đã được thanh lý nên không thể chấm dứt hợp đồng.',
  'Vehicle.ConcurrentModification':
    'Phương tiện vừa được thay đổi bởi một thao tác khác nên hợp đồng chưa bị chấm dứt. Thông tin đã được tải lại; vui lòng kiểm tra rồi thử lại.',
  [E.NotFound]: 'Không tìm thấy hợp đồng khai thác trên phương tiện này.',
  [E.NotTerminable]:
    'Hợp đồng không còn ở trạng thái có thể chấm dứt (chỉ bản nháp, hợp đồng chờ xác minh hoặc đang hiệu lực). Thông tin đã được tải lại.',
  [E.ReasonInvalid]: VEHICLE_AGREEMENT_TERMINATE_REASON_MESSAGE,
};

/**
 * Whether a failed terminate request may have ended the agreement anyway: a
 * network failure or a 5xx of that request (never sent again on its own).
 */
export function agreementTerminateOutcomeUnknown(
  failure: ApiErrorDescription,
): boolean {
  return ownershipChangeOutcomeUnknown(
    failure,
    /\/api\/vehicles\/[^/]+\/operating-agreements\/[^/]+\/terminate$/,
  );
}

/**
 * The body to send: the trimmed reason, or `{}` without one (the API
 * requires a body, and treats a blank reason as none).
 */
export function vehicleAgreementTerminateRequest(
  reason: string,
): TerminateVehicleAgreementRequest {
  const trimmed = reason.trim();
  return trimmed ? { reason: trimmed } : {};
}

/**
 * The reason's message when the API refused the reason itself: a 400 naming
 * `Reason` (`[StringLength(500)]`), or 422 `Agreement.ReasonInvalid`.
 * Null for any other failure.
 */
export function agreementTerminateReasonError(
  failure: ApiErrorDescription,
): string | null {
  return (failure.kind === 'validation' && 'reason' in failure.fieldErrors) ||
    failure.error.errorCode === E.ReasonInvalid
    ? VEHICLE_AGREEMENT_TERMINATE_REASON_MESSAGE
    : null;
}

/**
 * What the confirmation says the agreement is: its type, status and period,
 * from the answer alone (no party names: the API returns none).
 */
export function describeAgreementForTermination(
  agreement: VehicleAgreement,
): string {
  const summary = summarizeVehicleAgreement(agreement);
  const end = agreement.endDate
    ? `đến ${formatVehicleDate(agreement.endDate)}`
    : `(${OPEN_ENDED.toLowerCase()})`;
  return `Hợp đồng ${summary.type.toLowerCase()} (${summary.status.toLowerCase()}, từ ${formatVehicleDate(agreement.startDate)} ${end}) sẽ chuyển sang trạng thái “Đã chấm dứt”. Không thể hoàn tác thao tác này; hồ sơ hợp đồng vẫn được lưu lại.`;
}
