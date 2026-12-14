import {
  Organization,
  RegisterVehicleRequest,
  VehicleMasterData,
  VehiclePartyType,
} from '@freight-platform/models';
import {
  SPECIFICATION_ERROR_FIELDS,
  SPECIFICATION_ERROR_MESSAGES,
  SPECIFICATION_MESSAGES,
  toSpecificationRequest,
  utcToday,
  validateSpecification,
} from './vehicle-specification';

// The specification rules are shared with the update (edit) page.
export {
  COLOR_MAX_LENGTH,
  collapseWhitespace,
  MAX_HEIGHT_M,
  MAX_LENGTH_M,
  MAX_WEIGHT_KG,
  MAX_WIDTH_M,
  MIN_MANUFACTURE_YEAR,
  parseDecimal,
  selectableBodyTypes,
  selectableVehicleTypes,
  SPECIAL_VEHICLE_TYPES,
  TEXT_MAX_LENGTH,
  TRAILER_TYPES,
  TRANSMISSION_TYPES,
  utcToday,
} from './vehicle-specification';

/*
 * The rules of vehicle registration (`POST /api/vehicles`), written to the
 * same rules as FreightPlatformBE (read at commit 3841616):
 * - transport caps: `RegisterVehicleRequest`, `VehicleSpecificationRequest`
 * - plate: `LicensePlateFormat.Normalize`
 * - specification: see `vehicle-specification.ts`
 * - start date: `Vehicle.EnsureNotInFuture` (today in UTC)
 *
 * They only spare the user a round trip: the API stays the authority, and
 * anything it refuses comes back as a field error (`errorCode`).
 */

export const PLATE_MIN_LENGTH = 4;
export const PLATE_MAX_LENGTH = 12;
/** `[StringLength(20)]` on `RegisterVehicleRequest.LicensePlate`. */
export const PLATE_INPUT_MAX_LENGTH = 20;
/** Separators people type differently; the API drops them. */
const PLATE_SEPARATORS = /[ \-._]/g;

/** The plate as the API stores it, or `null` when the API would refuse it. */
export function normalizeLicensePlate(input: string): string | null {
  const value = input.trim().toUpperCase().replace(PLATE_SEPARATORS, '');
  return value.length >= PLATE_MIN_LENGTH &&
    value.length <= PLATE_MAX_LENGTH &&
    /^[A-Z0-9]+$/.test(value) &&
    /[A-Z]/.test(value) &&
    /\d/.test(value)
    ? value
    : null;
}

/** What the form holds; every input is a string except the trailer box. */
export interface RegistrationValues {
  readonly licensePlate: string;
  readonly ownerType: string;
  readonly ownerOrganizationId: string;
  readonly ownershipStartDate: string;
  readonly vehicleType: string;
  readonly bodyType: string;
  readonly manufacturer: string;
  readonly model: string;
  readonly manufactureYear: string;
  readonly color: string;
  readonly designGrossWeight: string;
  readonly payloadCapacity: string;
  readonly length: string;
  readonly width: string;
  readonly height: string;
  readonly volume: string;
  readonly hasTrailer: boolean;
  readonly trailerType: string;
  readonly trailerGrossWeight: string;
  readonly transmissionType: string;
  readonly specialVehicleType: string;
}

export type RegistrationField = keyof RegistrationValues;

/** Form order: the first field in error gets focus. */
export const REGISTRATION_FIELDS: readonly RegistrationField[] = [
  'licensePlate',
  'ownerType',
  'ownerOrganizationId',
  'ownershipStartDate',
  'vehicleType',
  'bodyType',
  'manufacturer',
  'model',
  'manufactureYear',
  'color',
  'transmissionType',
  'specialVehicleType',
  'designGrossWeight',
  'payloadCapacity',
  'length',
  'width',
  'height',
  'volume',
  'hasTrailer',
  'trailerType',
  'trailerGrossWeight',
];

export const REGISTRATION_MESSAGES = {
  licensePlateRequired: 'Vui lòng nhập biển số.',
  licensePlate:
    'Biển số gồm 4–12 chữ cái và chữ số (bỏ qua dấu cách, gạch ngang, dấu chấm), có ít nhất một chữ cái và một chữ số.',
  ownerType: 'Vui lòng chọn chủ sở hữu.',
  ownerOrganizationId: 'Vui lòng chọn tổ chức sở hữu xe.',
  ownerOrganizationInactive:
    'Tổ chức này không hoạt động nên không thể đăng ký xe.',
  ownershipStartDateRequired: 'Vui lòng chọn ngày bắt đầu sở hữu.',
  ownershipStartDate: 'Ngày không hợp lệ.',
  ownershipStartDateFuture: 'Ngày bắt đầu sở hữu không được ở tương lai.',
  ...SPECIFICATION_MESSAGES,
} as const;

const M = REGISTRATION_MESSAGES;

export interface RegistrationContext {
  readonly masterData: VehicleMasterData;
  /** The caller's organizations, when they were loaded. */
  readonly organizations: readonly Organization[];
  /** `yyyy-MM-dd`, in UTC. */
  readonly today: string;
}

export type RegistrationErrors = Partial<
  Readonly<Record<RegistrationField, string>>
>;

/**
 * The fields the API would refuse, with a Vietnamese message each. Empty when
 * the values can be sent.
 */
export function validateRegistration(
  values: RegistrationValues,
  context: RegistrationContext,
): RegistrationErrors {
  const errors: Partial<Record<RegistrationField, string>> = {};

  if (!values.licensePlate.trim()) {
    errors.licensePlate = M.licensePlateRequired;
  } else if (
    values.licensePlate.length > PLATE_INPUT_MAX_LENGTH ||
    !normalizeLicensePlate(values.licensePlate)
  ) {
    errors.licensePlate = M.licensePlate;
  }

  if (values.ownerType !== 'USER' && values.ownerType !== 'ORGANIZATION') {
    errors.ownerType = M.ownerType;
  } else if (values.ownerType === 'ORGANIZATION') {
    const organization = context.organizations.find(
      (o) => o.id === values.ownerOrganizationId,
    );
    if (!organization) {
      errors.ownerOrganizationId = M.ownerOrganizationId;
    } else if (organization.status !== 'ACTIVE') {
      errors.ownerOrganizationId = M.ownerOrganizationInactive;
    }
  }

  const date = values.ownershipStartDate;
  if (!date) {
    errors.ownershipStartDate = M.ownershipStartDateRequired;
  } else if (!isDate(date)) {
    errors.ownershipStartDate = M.ownershipStartDate;
  } else if (date > context.today) {
    errors.ownershipStartDate = M.ownershipStartDateFuture;
  }

  Object.assign(errors, validateSpecification(values, context));

  return errors;
}

/**
 * The request for values that passed `validateRegistration`: every property
 * is sent, optional ones as `null`; texts collapsed and the plate normalized
 * as the API would store them.
 */
export function toRegisterVehicleRequest(
  values: RegistrationValues,
): RegisterVehicleRequest {
  const ownerType = values.ownerType as VehiclePartyType;
  return {
    licensePlate: normalizeLicensePlate(values.licensePlate) ?? '',
    specification: toSpecificationRequest(values),
    ownerType,
    ownerOrganizationId:
      ownerType === 'ORGANIZATION' ? values.ownerOrganizationId : null,
    ownershipStartDate: values.ownershipStartDate,
  };
}

/** A real calendar date written `yyyy-MM-dd`. */
export function isDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && utcToday(date) === value;
}

/**
 * The form field an `errorCode` of `POST /api/vehicles` belongs to. Codes that
 * name several fields point at the first; those without a field are shown
 * above the form.
 */
export const REGISTRATION_ERROR_FIELDS: Readonly<
  Record<string, RegistrationField>
> = {
  'Vehicle.LicensePlateInvalid': 'licensePlate',
  'Vehicle.LicensePlateInUse': 'licensePlate',
  'Party.TypeInvalid': 'ownerType',
  'Vehicle.OwnerOrganizationNotAllowed': 'ownerOrganizationId',
  ...SPECIFICATION_ERROR_FIELDS,
  'Ownership.StartInFuture': 'ownershipStartDate',
};

/** Vietnamese messages of the `errorCode`s of `POST /api/vehicles`. */
export const REGISTRATION_ERROR_MESSAGES: Readonly<Record<string, string>> = {
  'Vehicle.LicensePlateInvalid': M.licensePlate,
  'Vehicle.LicensePlateInUse': 'Biển số này đã được đăng ký cho một xe khác.',
  'Party.TypeInvalid': M.ownerType,
  'Vehicle.OwnerOrganizationNotAllowed':
    'Bạn không có quyền đăng ký xe cho chủ sở hữu đã chọn. Chỉ có thể đăng ký cho chính bạn hoặc cho tổ chức đang hoạt động mà bạn được phép quản lý quyền sở hữu xe.',
  ...SPECIFICATION_ERROR_MESSAGES,
  'Ownership.StartInFuture': M.ownershipStartDateFuture,
};
