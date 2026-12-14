import { StatusSeverity } from '@freight-platform/ui';
import {
  SpecialVehicleType,
  TrailerType,
  TransmissionType,
  VehicleAgreementStatus,
  VehicleAgreementType,
  VehicleOwnershipClaimType,
  VehicleOwnershipState,
  VehicleOwnershipStatus,
  VehiclePartyType,
  VehicleRelation,
  VehicleStatus,
} from '@freight-platform/models';

/**
 * Vietnamese display text for the Vehicles API codes. Display only: nothing is
 * ever authorized from these labels. Vehicle and body type names are not here:
 * they come from the API's master data (`GET /api/vehicle-types`).
 */
export const VEHICLE_STATUS_LABELS: Readonly<Record<VehicleStatus, string>> = {
  ACTIVE: 'Đang hoạt động',
  INACTIVE: 'Ngừng hoạt động',
  DECOMMISSIONED: 'Đã thanh lý',
};

export const VEHICLE_STATUS_SEVERITIES: Readonly<
  Record<VehicleStatus, StatusSeverity>
> = {
  ACTIVE: 'success',
  INACTIVE: 'warn',
  DECOMMISSIONED: 'secondary',
};

/** How the signed-in user is related to a vehicle (`relation`). */
export const VEHICLE_RELATION_LABELS: Readonly<
  Record<VehicleRelation, string>
> = {
  MANAGER: 'Quản lý',
  OPERATOR: 'Vận hành',
};

/** `VehicleDto.ownershipStatus`: whether the platform verified the owner. */
export const VEHICLE_OWNERSHIP_STATE_LABELS: Readonly<
  Record<VehicleOwnershipState, string>
> = {
  VERIFIED: 'Đã xác minh',
  PENDING_VERIFICATION: 'Chờ xác minh',
  NOT_VERIFIED: 'Chưa xác minh',
};

export const VEHICLE_OWNERSHIP_STATE_SEVERITIES: Readonly<
  Record<VehicleOwnershipState, StatusSeverity>
> = {
  VERIFIED: 'success',
  PENDING_VERIFICATION: 'info',
  NOT_VERIFIED: 'warn',
};

/** `OwnershipStatus` of one ownership record (current or history). */
export const VEHICLE_OWNERSHIP_STATUS_LABELS: Readonly<
  Record<VehicleOwnershipStatus, string>
> = {
  PENDING_VERIFICATION: 'Chờ xác minh',
  VERIFIED: 'Đã xác minh',
  REJECTED: 'Bị từ chối',
  CANCELLED: 'Đã hủy',
  ENDED: 'Đã kết thúc',
};

export const VEHICLE_OWNERSHIP_STATUS_SEVERITIES: Readonly<
  Record<VehicleOwnershipStatus, StatusSeverity>
> = {
  PENDING_VERIFICATION: 'info',
  VERIFIED: 'success',
  REJECTED: 'danger',
  CANCELLED: 'secondary',
  ENDED: 'secondary',
};

/** `OwnershipClaimType`: how an ownership record arose. */
export const VEHICLE_OWNERSHIP_CLAIM_TYPE_LABELS: Readonly<
  Record<VehicleOwnershipClaimType, string>
> = {
  REGISTRATION: 'Đăng ký xe',
  TRANSFER: 'Chuyển nhượng',
};

/** `PartyType`: who an owner is. */
export const VEHICLE_PARTY_TYPE_LABELS: Readonly<
  Record<VehiclePartyType, string>
> = {
  USER: 'Cá nhân',
  ORGANIZATION: 'Tổ chức',
};

/** `AgreementType`: what kind of operating right an agreement grants. */
export const VEHICLE_AGREEMENT_TYPE_LABELS: Readonly<
  Record<VehicleAgreementType, string>
> = {
  OWNER_OPERATED: 'Chủ xe tự khai thác',
  LEASE: 'Cho thuê xe',
  AFFILIATION: 'Liên kết khai thác',
  SERVICE_CONTRACT: 'Dịch vụ vận tải',
};

/**
 * `AgreementStatus` of an operating agreement, as of today. Display only: an
 * `ACTIVE` agreement never proves that the signed-in user may open the vehicle.
 */
export const VEHICLE_AGREEMENT_STATUS_LABELS: Readonly<
  Record<VehicleAgreementStatus, string>
> = {
  DRAFT: 'Bản nháp',
  PENDING_VERIFICATION: 'Chờ xác minh',
  ACTIVE: 'Đang hiệu lực',
  EXPIRED: 'Hết hạn',
  TERMINATED: 'Đã chấm dứt',
  REJECTED: 'Bị từ chối',
};

export const VEHICLE_AGREEMENT_STATUS_SEVERITIES: Readonly<
  Record<VehicleAgreementStatus, StatusSeverity>
> = {
  DRAFT: 'secondary',
  PENDING_VERIFICATION: 'info',
  ACTIVE: 'success',
  EXPIRED: 'warn',
  TERMINATED: 'secondary',
  REJECTED: 'danger',
};

/** `TransmissionType` codes. */
export const TRANSMISSION_TYPE_LABELS: Readonly<
  Record<TransmissionType, string>
> = {
  MANUAL: 'Số sàn',
  AUTOMATIC: 'Số tự động',
  AUTOMATED_MANUAL: 'Số sàn tự động (AMT)',
};

/** `SpecialVehicleType` codes. */
export const SPECIAL_VEHICLE_TYPE_LABELS: Readonly<
  Record<SpecialVehicleType, string>
> = {
  OVERSIZE_OVERWEIGHT: 'Quá khổ, quá tải',
  HAZARDOUS_GOODS: 'Chở hàng nguy hiểm',
  VEHICLE_CARRIER: 'Chở ô tô',
  LIVESTOCK: 'Chở gia súc',
  OTHER: 'Khác',
};

/** `TrailerType` codes. */
export const TRAILER_TYPE_LABELS: Readonly<Record<TrailerType, string>> = {
  SEMI_TRAILER: 'Sơ mi rơ moóc',
  FULL_TRAILER: 'Rơ moóc',
  OTHER: 'Khác',
};

/** Messages of the `errorCode`s `GET /api/vehicles` can answer with (400). */
export const VEHICLE_LIST_ERROR_MESSAGES: Readonly<Record<string, string>> = {
  'Vehicle.StatusInvalid': 'Trạng thái trong bộ lọc không hợp lệ.',
  'Vehicle.VehicleTypeUnknown': 'Loại xe trong bộ lọc không còn tồn tại.',
  'Vehicle.BodyTypeUnknown': 'Loại thùng trong bộ lọc không còn tồn tại.',
  'Vehicle.LicensePlateInvalid': 'Biển số cần tìm không hợp lệ.',
  'Paging.Invalid': 'Trang được yêu cầu không hợp lệ.',
};

/** A code the app has no text for is shown as it is. */
export function vehicleLabelOf(
  labels: Readonly<Record<string, string>>,
  code: string,
): string {
  return labels[code] ?? code;
}

const DATE_TIME_FORMAT = new Intl.DateTimeFormat('vi-VN', {
  dateStyle: 'medium',
  timeStyle: 'short',
});

/** A timestamp with its time; an unreadable one as it is. */
export function formatVehicleDateTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : DATE_TIME_FORMAT.format(date);
}

const NUMBER_FORMAT = new Intl.NumberFormat('vi-VN', {
  maximumFractionDigits: 2,
});

const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;
const DATE_FORMAT = new Intl.DateTimeFormat('vi-VN', {
  dateStyle: 'medium',
  timeZone: 'UTC',
});

/**
 * A `DateOnly` (`yyyy-MM-dd`) as a calendar date. Read and shown in UTC, so
 * the day never shifts with the browser's time zone; anything else as it is.
 */
export function formatVehicleDate(value: string): string {
  const match = DATE_ONLY.exec(value);
  if (!match) {
    return value;
  }
  const [year, month, day] = match.slice(1).map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
    ? DATE_FORMAT.format(date)
    : value;
}

/** A measurement with its unit, e.g. `15.000 kg` or `9,5 m` (Vietnamese separators). */
export function formatMeasure(value: number, unit: string): string {
  return `${NUMBER_FORMAT.format(value)}\u00a0${unit}`;
}

/** `LicensePlateFormat.MaxLength`: the longest plate (and plate search). */
export const LICENSE_PLATE_MAX_LENGTH = 12;

/**
 * A licence plate search as the API reads it (`NormalizePlateSearch`): trimmed,
 * upper-cased, spaces, `-`, `.` and `_` removed, then 1–12 ASCII letters or
 * digits. `null` when the API would refuse it (400 `Vehicle.LicensePlateInvalid`).
 */
export function normalizePlateSearch(input: string): string | null {
  const value = input
    .trim()
    .toUpperCase()
    .replace(/[ \-._]/g, '');
  return value.length >= 1 &&
    value.length <= LICENSE_PLATE_MAX_LENGTH &&
    /^[A-Z0-9]+$/.test(value)
    ? value
    : null;
}

/**
 * A vehicle or body type code as the API reads it (`MasterDataCode.Normalize`):
 * trimmed, upper-cased, 2–40 of `A-Z`, `0-9` and `_`. `null` otherwise. Whether
 * such a code exists is for the API to say.
 */
export function normalizeMasterDataCode(input: string): string | null {
  const value = input.trim().toUpperCase();
  return /^[A-Z0-9_]{2,40}$/.test(value) ? value : null;
}
