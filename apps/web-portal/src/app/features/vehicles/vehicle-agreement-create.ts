import { ApiErrorDescription } from '@freight-platform/api';
import {
  CreateVehicleAgreementRequest,
  Vehicle,
  VehicleAgreement,
  VehicleAgreementErrorCodes as E,
  VehicleAgreementType,
  VehiclePermissions,
} from '@freight-platform/models';
import { vehicleAllows } from '@freight-platform/permissions';
import { sameId } from '../organizations/organization-labels';
import { VehiclePartyRef } from './vehicle-agreement-operator';
import { ownershipChangeOutcomeUnknown } from './vehicle-ownership-claim';
import { isDate } from './vehicle-registration';

/*
 * Creating and submitting an operating agreement, to the rules of
 * FreightPlatformBE (read in the working tree on top of c0ef0dc).
 *
 * `POST /api/vehicles/{vehicleId}/operating-agreements` (201, a DRAFT), in
 * order:
 * - model binding of `CreateOperatingAgreementRequest` (400 with `errors`:
 *   agreementType required, startDate required, dates and ids parseable);
 * - 400 `Agreement.TypeInvalid`, before the vehicle is read;
 * - `VehicleContextLoader.ForManagerChangeAsync(AGREEMENT.MANAGE)`: 404
 *   `Vehicle.NotFound`, 403 `Vehicle.Forbidden`, 422 `Vehicle.PartyNotActive`;
 * - the operator (unless OWNER_OPERATED without operator fields, which takes
 *   the managing party): 400 `Party.TypeInvalid`, 400 `Party.NotFound` (no
 *   such **active** user or organization), then 400 `Document.NotUsable`;
 * - `Vehicle.CreateOperatingAgreement`: 422 `Vehicle.Decommissioned`,
 *   `Agreement.OwnershipNotVerified`, `Agreement.OperatorInvalid`,
 *   `Agreement.DatesInvalid`, `Agreement.StartsBeforeOwnership`;
 * - the save: 409 `Vehicle.ConcurrentModification` (nothing saved).
 *
 * `POST …/operating-agreements/{agreementId}/submit` (no body; 200,
 * PENDING_VERIFICATION): the same vehicle check, 404 `Agreement.NotFound`,
 * then `Vehicle.SubmitOperatingAgreement`: 422 `Vehicle.Decommissioned`,
 * `Agreement.OwnerChanged`, `Agreement.AlreadyEnded`, `Agreement.Conflict`,
 * `Agreement.NotDraft`; then 409 `Vehicle.ConcurrentModification`.
 *
 * There is no `Party.NotActive` code: an inactive operator is
 * `Party.NotFound`; an inactive managing party is `Vehicle.PartyNotActive`.
 * The API stays the authority; these checks only spare a round trip.
 */

/**
 * Whether this answer of `GET /api/vehicles/{id}` offers creating an
 * agreement: `VEHICLES.AGREEMENT.MANAGE` in its `permissions`, a vehicle that
 * is not decommissioned and a VERIFIED ownership (the API refuses the others
 * with 422). Never from the relation or a role. The create page also reads
 * the current ownership, which is the owner the agreement will name.
 */
export function vehicleAgreementCreateAllowed(
  vehicle: Vehicle | null,
): boolean {
  return (
    !!vehicle &&
    vehicle.status !== 'DECOMMISSIONED' &&
    vehicle.ownershipStatus === 'VERIFIED' &&
    vehicleAllows(vehicle, VehiclePermissions.AgreementManage)
  );
}

/**
 * Whether this answer offers submitting `agreement`: a DRAFT of a vehicle
 * whose answer grants `VEHICLES.AGREEMENT.MANAGE` and is not decommissioned.
 * Whether the owner changed, the end date passed or another agreement
 * conflicts only the API decides.
 */
export function vehicleAgreementSubmitAllowed(
  vehicle: Vehicle | null,
  agreement: VehicleAgreement | null,
): boolean {
  return (
    !!vehicle &&
    !!agreement &&
    agreement.status === 'DRAFT' &&
    vehicle.status !== 'DECOMMISSIONED' &&
    vehicleAllows(vehicle, VehiclePermissions.AgreementManage)
  );
}

export const AGREEMENT_CREATE_MESSAGES = {
  typeRequired: 'Vui lòng chọn loại hợp đồng.',
  startRequired: 'Vui lòng chọn ngày bắt đầu.',
  dateInvalid: 'Ngày không hợp lệ.',
  startBeforeOwnership:
    'Ngày bắt đầu không được trước ngày bắt đầu sở hữu của chủ sở hữu hiện tại.',
  endBeforeStart: 'Ngày kết thúc không được trước ngày bắt đầu.',
} as const;

/** The form's values, as typed (dates as `yyyy-MM-dd`, or empty). */
export interface VehicleAgreementFormValues {
  readonly agreementType: VehicleAgreementType | null;
  readonly startDate: string;
  readonly endDate: string;
}

export interface VehicleAgreementFormErrors {
  readonly agreementType: string | null;
  readonly startDate: string | null;
  readonly endDate: string | null;
}

/**
 * The form's own errors (the operator's are the operator field's). The
 * dates are calendar days: compared as `yyyy-MM-dd` strings, never through a
 * time zone.
 */
export function validateVehicleAgreementForm(
  values: VehicleAgreementFormValues,
  ownershipStartDate: string | null,
): VehicleAgreementFormErrors {
  const start = values.startDate.trim();
  const end = values.endDate.trim();
  let startDate: string | null = null;
  if (!start) {
    startDate = AGREEMENT_CREATE_MESSAGES.startRequired;
  } else if (!isDate(start)) {
    startDate = AGREEMENT_CREATE_MESSAGES.dateInvalid;
  } else if (ownershipStartDate && start < ownershipStartDate) {
    startDate = AGREEMENT_CREATE_MESSAGES.startBeforeOwnership;
  }
  let endDate: string | null = null;
  if (end) {
    if (!isDate(end)) {
      endDate = AGREEMENT_CREATE_MESSAGES.dateInvalid;
    } else if (isDate(start) && end < start) {
      endDate = AGREEMENT_CREATE_MESSAGES.endBeforeStart;
    }
  }
  return {
    agreementType: values.agreementType
      ? null
      : AGREEMENT_CREATE_MESSAGES.typeRequired,
    startDate,
    endDate,
  };
}

/** Messages of the `errorCode`s the create request answers with. */
export const VEHICLE_AGREEMENT_CREATE_ERROR_MESSAGES: Readonly<
  Record<string, string>
> = {
  'Vehicle.NotFound':
    'Phương tiện không tồn tại hoặc bạn không còn quyền truy cập.',
  'Vehicle.Forbidden':
    'Bạn không có quyền tạo hợp đồng khai thác cho phương tiện này. Hợp đồng chưa được tạo.',
  'Vehicle.PartyNotActive':
    'Bên quản lý phương tiện hiện không hoạt động nên chưa thể tạo hợp đồng.',
  'Vehicle.Decommissioned':
    'Phương tiện đã được thanh lý nên không thể tạo hợp đồng khai thác.',
  'Vehicle.ConcurrentModification':
    'Phương tiện vừa được thay đổi bởi một thao tác khác nên hợp đồng chưa được tạo. Thông tin đã được tải lại; vui lòng kiểm tra rồi gửi lại.',
  [E.TypeInvalid]: 'Loại hợp đồng không hợp lệ.',
  [E.PartyTypeInvalid]: 'Bên khai thác không hợp lệ. Vui lòng chọn lại.',
  [E.PartyNotFound]:
    'Bên khai thác không còn tồn tại hoặc không còn hoạt động. Vui lòng chọn bên khác.',
  [E.DocumentNotUsable]:
    'Giấy tờ hợp đồng không dùng được cho phương tiện này.',
  [E.OwnershipNotVerified]:
    'Phương tiện không còn chủ sở hữu được xác minh nên không thể tạo hợp đồng. Hợp đồng chưa được tạo.',
  [E.OperatorInvalid]:
    'Bên khai thác không hợp lệ với loại hợp đồng: chủ xe tự khai thác phải là chủ sở hữu, các loại khác phải là bên khác chủ sở hữu.',
  [E.DatesInvalid]: AGREEMENT_CREATE_MESSAGES.endBeforeStart,
  [E.StartsBeforeOwnership]: AGREEMENT_CREATE_MESSAGES.startBeforeOwnership,
};

/** The form field a refusal belongs to (fixed there, then sent again). */
export type VehicleAgreementField =
  'agreementType' | 'operator' | 'startDate' | 'endDate';

export const VEHICLE_AGREEMENT_CREATE_ERROR_FIELDS: Readonly<
  Record<string, VehicleAgreementField>
> = {
  [E.TypeInvalid]: 'agreementType',
  [E.PartyTypeInvalid]: 'operator',
  [E.PartyNotFound]: 'operator',
  [E.OperatorInvalid]: 'operator',
  [E.DatesInvalid]: 'endDate',
  [E.StartsBeforeOwnership]: 'startDate',
};

/** Request properties of model validation errors, by form field. */
export const VEHICLE_AGREEMENT_MODEL_FIELDS: Readonly<
  Record<string, VehicleAgreementField>
> = {
  agreementType: 'agreementType',
  operatorType: 'operator',
  operatorUserId: 'operator',
  operatorOrganizationId: 'operator',
  startDate: 'startDate',
  endDate: 'endDate',
};

/** Messages of the `errorCode`s the submit request answers with. */
export const VEHICLE_AGREEMENT_SUBMIT_ERROR_MESSAGES: Readonly<
  Record<string, string>
> = {
  'Vehicle.NotFound':
    'Phương tiện không tồn tại hoặc bạn không còn quyền truy cập.',
  'Vehicle.Forbidden':
    'Bạn không có quyền gửi hợp đồng này để xác minh. Hợp đồng chưa được gửi.',
  'Vehicle.PartyNotActive':
    'Bên quản lý phương tiện hiện không hoạt động nên chưa thể gửi hợp đồng.',
  'Vehicle.Decommissioned':
    'Phương tiện đã được thanh lý nên không thể gửi hợp đồng để xác minh.',
  'Vehicle.ConcurrentModification':
    'Phương tiện vừa được thay đổi bởi một thao tác khác nên hợp đồng chưa được gửi. Thông tin đã được tải lại; vui lòng kiểm tra rồi thử lại.',
  [E.NotFound]: 'Không tìm thấy hợp đồng khai thác trên phương tiện này.',
  [E.NotDraft]:
    'Hợp đồng không còn là bản nháp (có thể đã được gửi), nên không thể gửi lại.',
  [E.AlreadyEnded]:
    'Ngày kết thúc của hợp đồng đã qua nên không thể gửi để xác minh.',
  [E.Conflict]:
    'Một hợp đồng khai thác đang có hiệu lực của phương tiện đã cấp quyền khai thác không tương thích (độc quyền) trong khoảng thời gian trùng với hợp đồng này. Hợp đồng chưa được gửi.',
  [E.OwnerChanged]:
    'Bản nháp này do chủ sở hữu trước của phương tiện lập. Chủ sở hữu đã thay đổi nên không thể gửi bản nháp này; vui lòng tạo hợp đồng mới.',
};

/**
 * Whether a failed create request may have created the agreement anyway: a
 * network failure or a 5xx of that request (never sent again on its own).
 */
export function agreementCreateOutcomeUnknown(
  failure: ApiErrorDescription,
): boolean {
  return ownershipChangeOutcomeUnknown(
    failure,
    /\/api\/vehicles\/[^/]+\/operating-agreements$/,
  );
}

/** Same for a submit request. */
export function agreementSubmitOutcomeUnknown(
  failure: ApiErrorDescription,
): boolean {
  return ownershipChangeOutcomeUnknown(
    failure,
    /\/api\/vehicles\/[^/]+\/operating-agreements\/[^/]+\/submit$/,
  );
}

/**
 * How long before the request was sent a found draft may have been created
 * and still count: allows for the server's clock being behind the browser's.
 */
export const RECONCILE_CLOCK_SKEW_MS = 10 * 60 * 1000;

/**
 * Whether `agreement` is the draft `request` may have created: a DRAFT with
 * the same type, operator (the owner for OWNER_OPERATED), dates and
 * document, created no earlier than `sentAt` less the clock skew. The DTO
 * has no creator: an identical draft made by someone else at the same time
 * would match too (shown as a candidate, never acted upon).
 */
export function matchesCreatedAgreement(
  agreement: VehicleAgreement,
  request: CreateVehicleAgreementRequest,
  owner: VehiclePartyRef,
  sentAt: number,
): boolean {
  const operator: VehiclePartyRef | null =
    request.agreementType === 'OWNER_OPERATED'
      ? owner
      : request.operatorType === 'USER'
        ? { type: 'USER', id: request.operatorUserId }
        : request.operatorType === 'ORGANIZATION'
          ? { type: 'ORGANIZATION', id: request.operatorOrganizationId }
          : null;
  const operatorId =
    agreement.operatorType === 'USER'
      ? agreement.operatorUserId
      : agreement.operatorOrganizationId;
  const created = Date.parse(agreement.createdAt);
  return (
    agreement.status === 'DRAFT' &&
    agreement.agreementType === request.agreementType &&
    operator !== null &&
    agreement.operatorType === operator.type &&
    !!operatorId &&
    sameId(operatorId, operator.id) &&
    agreement.startDate === request.startDate &&
    (agreement.endDate ?? null) === (request.endDate ?? null) &&
    (agreement.agreementDocumentId ?? null) ===
      (request.agreementDocumentId ?? null) &&
    !Number.isNaN(created) &&
    created >= sentAt - RECONCILE_CLOCK_SKEW_MS
  );
}

/** Drafts read per page while reconciling (the API's maximum). */
export const RECONCILE_PAGE_SIZE = 100;
/** Pages of drafts read at most while reconciling. */
export const RECONCILE_MAX_PAGES = 5;
