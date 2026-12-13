import {
  SpecialVehicleType,
  TrailerType,
  TransmissionType,
  Vehicle,
  VehicleBodyType,
  VehicleMasterData,
  VehicleSpecificationRequest,
  VehicleType,
} from '@freight-platform/models';

/*
 * The rules of a vehicle's technical description (`VehicleSpecificationRequest`),
 * shared by registration (`POST /api/vehicles`) and update
 * (`PUT /api/vehicles/{id}`), written to the same rules as FreightPlatformBE
 * (read at commit 3841616):
 * - classification: `VehicleClassification.TryCreate` (an inactive vehicle or
 *   body type is accepted only when it is the vehicle's current one)
 * - specification: `VehicleSpecification.Validate`
 *
 * They only spare the user a round trip: the API stays the authority, and
 * anything it refuses comes back as a field error (`errorCode`).
 */

export const TEXT_MAX_LENGTH = 100;
export const COLOR_MAX_LENGTH = 50;
export const MIN_MANUFACTURE_YEAR = 1950;
export const MAX_WEIGHT_KG = 500_000;
export const MAX_LENGTH_M = 50;
export const MAX_WIDTH_M = 10;
export const MAX_HEIGHT_M = 10;

/** Trimmed, runs of whitespace collapsed to one space (`Text.CollapseWhitespace`). */
export function collapseWhitespace(input: string): string {
  return input.split(/\s+/).filter(Boolean).join(' ');
}

/**
 * A decimal typed in the form: digits with `.` or `,` as the decimal mark (no
 * thousands separators). `scale` is false when it has more than 2 decimals.
 */
export function parseDecimal(
  input: string,
): { value: number; scale: boolean } | null {
  const match = /^(\d+)(?:[.,](\d+))?$/.exec(input.trim());
  if (!match) {
    return null;
  }
  const value = Number(`${match[1]}.${match[2] ?? '0'}`);
  return Number.isFinite(value)
    ? { value, scale: (match[2] ?? '').replace(/0+$/, '').length <= 2 }
    : null;
}

/** A number as it is typed in the form (Vietnamese decimal comma). */
export function formatDecimalInput(value: number | null): string {
  return value === null ? '' : String(value).replace('.', ',');
}

/** Today in UTC (`yyyy-MM-dd`): the calendar of the API. */
export function utcToday(now = new Date()): string {
  return now.toISOString().slice(0, 10);
}

/**
 * The vehicle's current classification, when it is edited: the API keeps an
 * inactive vehicle or body type only when it is the one the vehicle has.
 */
export interface CurrentClassification {
  readonly vehicleType: string;
  readonly bodyType: string | null;
}

/**
 * The vehicle types that can be chosen: the active ones, plus the vehicle's
 * current type when it is inactive (in master-data order).
 */
export function selectableVehicleTypes(
  data: VehicleMasterData,
  current?: CurrentClassification | null,
): readonly VehicleType[] {
  return data.vehicleTypes.filter(
    (type) => type.isActive || type.code === current?.vehicleType,
  );
}

/**
 * The body types that can be chosen for `type`, in master-data order: those
 * it accepts that are active, or that are the vehicle's current body type.
 */
export function selectableBodyTypes(
  data: VehicleMasterData,
  type: VehicleType | undefined,
  current?: CurrentClassification | null,
): readonly VehicleBodyType[] {
  if (!type) {
    return [];
  }
  const compatible = new Set(type.compatibleBodyTypes);
  return data.bodyTypes.filter(
    (body) =>
      compatible.has(body.code) &&
      (body.isActive || body.code === current?.bodyType),
  );
}

/** What the form holds for the specification; strings except the trailer box. */
export interface SpecificationValues {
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

export type SpecificationField = keyof SpecificationValues;

/** Form order: the first field in error gets focus. */
export const SPECIFICATION_FIELDS: readonly SpecificationField[] = [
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

/** The form values of a vehicle as the API returned it. */
export function specificationValuesOf(vehicle: Vehicle): SpecificationValues {
  return {
    vehicleType: vehicle.vehicleType,
    bodyType: vehicle.bodyType ?? '',
    manufacturer: vehicle.manufacturer ?? '',
    model: vehicle.model ?? '',
    manufactureYear:
      vehicle.manufactureYear === null ? '' : String(vehicle.manufactureYear),
    color: vehicle.color ?? '',
    designGrossWeight: formatDecimalInput(vehicle.designGrossWeight),
    payloadCapacity: formatDecimalInput(vehicle.payloadCapacity),
    length: formatDecimalInput(vehicle.length),
    width: formatDecimalInput(vehicle.width),
    height: formatDecimalInput(vehicle.height),
    volume: formatDecimalInput(vehicle.volume),
    hasTrailer: vehicle.hasTrailer,
    trailerType: vehicle.hasTrailer ? (vehicle.trailerType ?? '') : '',
    trailerGrossWeight: vehicle.hasTrailer
      ? formatDecimalInput(vehicle.trailerGrossWeight)
      : '',
    transmissionType: vehicle.transmissionType ?? '',
    specialVehicleType: vehicle.specialVehicleType ?? '',
  };
}

export const SPECIFICATION_MESSAGES = {
  vehicleType: 'Vui lòng chọn loại xe.',
  bodyType: 'Loại xe này cần chọn loại thùng.',
  bodyTypeIncompatible: 'Loại thùng này không lắp được cho loại xe đã chọn.',
  manufacturer: `Tối đa ${TEXT_MAX_LENGTH} ký tự.`,
  model: `Tối đa ${TEXT_MAX_LENGTH} ký tự.`,
  color: `Tối đa ${COLOR_MAX_LENGTH} ký tự.`,
  manufactureYear: (max: number) =>
    `Năm sản xuất là số nguyên từ ${MIN_MANUFACTURE_YEAR} đến ${max}.`,
  number: 'Vui lòng nhập một số, ví dụ 8250,5.',
  decimals: 'Tối đa 2 chữ số thập phân.',
  required: 'Vui lòng nhập giá trị này.',
  designGrossWeight: 'Khối lượng phải lớn hơn 0 và không quá 500.000 kg.',
  payloadCapacity: 'Tải trọng phải từ 0 đến khối lượng toàn bộ thiết kế.',
  length: `Chiều dài phải lớn hơn 0 và không quá ${MAX_LENGTH_M} m.`,
  width: `Chiều rộng phải lớn hơn 0 và không quá ${MAX_WIDTH_M} m.`,
  height: `Chiều cao phải lớn hơn 0 và không quá ${MAX_HEIGHT_M} m.`,
  volume:
    'Thể tích phải lớn hơn 0 và không quá chiều dài × chiều rộng × chiều cao.',
  trailerNotSupported: 'Loại xe này không đăng ký kèm rơ moóc.',
  trailerType: 'Vui lòng chọn loại rơ moóc.',
  trailerGrossWeight:
    'Khối lượng rơ moóc phải lớn hơn 0 và không quá 500.000 kg.',
} as const;

const M = SPECIFICATION_MESSAGES;

export interface SpecificationContext {
  readonly masterData: VehicleMasterData;
  /** `yyyy-MM-dd`, in UTC: the manufacture year may be next year at most. */
  readonly today: string;
  /** The vehicle's current classification when it is edited. */
  readonly current?: CurrentClassification | null;
}

export type SpecificationErrors = Partial<
  Readonly<Record<SpecificationField, string>>
>;

/**
 * The specification fields the API would refuse, with a Vietnamese message
 * each. Empty when the values can be sent.
 */
export function validateSpecification(
  values: SpecificationValues,
  context: SpecificationContext,
): SpecificationErrors {
  const errors: Partial<Record<SpecificationField, string>> = {};
  const { masterData, current } = context;

  const type = selectableVehicleTypes(masterData, current).find(
    (t) => t.code === values.vehicleType,
  );
  if (!type) {
    errors.vehicleType = M.vehicleType;
  } else {
    const bodies = selectableBodyTypes(masterData, type, current);
    if (!values.bodyType) {
      if (type.requiresBodyType) {
        errors.bodyType = M.bodyType;
      }
    } else if (!bodies.some((body) => body.code === values.bodyType)) {
      errors.bodyType = M.bodyTypeIncompatible;
    }
    if (values.hasTrailer && !type.supportsTrailer) {
      errors.hasTrailer = M.trailerNotSupported;
    }
  }

  for (const [field, max] of [
    ['manufacturer', TEXT_MAX_LENGTH],
    ['model', TEXT_MAX_LENGTH],
    ['color', COLOR_MAX_LENGTH],
  ] as const) {
    const text = collapseWhitespace(values[field]);
    // eslint-disable-next-line no-control-regex
    if (text.length > max || /[\u0000-\u001f\u007f-\u009f]/.test(text)) {
      errors[field] = M[field];
    }
  }

  const maxYear = Number(context.today.slice(0, 4)) + 1;
  const year = values.manufactureYear.trim();
  if (
    year &&
    (!/^\d{1,4}$/.test(year) ||
      Number(year) < MIN_MANUFACTURE_YEAR ||
      Number(year) > maxYear)
  ) {
    errors.manufactureYear = M.manufactureYear(maxYear);
  }

  const measure = (
    field: SpecificationField & keyof typeof M,
    max: number,
    raw: string,
  ): number | null => {
    if (!raw.trim()) {
      errors[field] = M.required;
      return null;
    }
    const parsed = parseDecimal(raw);
    if (!parsed) {
      errors[field] = M.number;
      return null;
    }
    if (!parsed.scale) {
      errors[field] = M.decimals;
      return null;
    }
    if (parsed.value <= 0 || parsed.value > max) {
      errors[field] = M[field] as string;
      return null;
    }
    return parsed.value;
  };

  const gross = measure(
    'designGrossWeight',
    MAX_WEIGHT_KG,
    values.designGrossWeight,
  );
  const length = measure('length', MAX_LENGTH_M, values.length);
  const width = measure('width', MAX_WIDTH_M, values.width);
  const height = measure('height', MAX_HEIGHT_M, values.height);

  if (!values.payloadCapacity.trim()) {
    errors.payloadCapacity = M.required;
  } else {
    const payload = parseDecimal(values.payloadCapacity);
    if (!payload) {
      errors.payloadCapacity = M.number;
    } else if (!payload.scale) {
      errors.payloadCapacity = M.decimals;
    } else if (gross !== null && payload.value > gross) {
      errors.payloadCapacity = M.payloadCapacity;
    }
  }

  if (values.volume.trim()) {
    const volume = parseDecimal(values.volume);
    if (!volume) {
      errors.volume = M.number;
    } else if (!volume.scale) {
      errors.volume = M.decimals;
    } else if (
      volume.value <= 0 ||
      (length !== null &&
        width !== null &&
        height !== null &&
        // In hundredths, so the comparison is exact.
        cents(volume.value) * 10_000 >
          cents(length) * cents(width) * cents(height))
    ) {
      errors.volume = M.volume;
    }
  }

  if (values.hasTrailer && !errors.hasTrailer) {
    if (!isCode(values.trailerType, TRAILER_TYPES)) {
      errors.trailerType = M.trailerType;
    }
    const weight = values.trailerGrossWeight.trim();
    const parsed = weight ? parseDecimal(weight) : null;
    if (!weight) {
      errors.trailerGrossWeight = M.required;
    } else if (!parsed) {
      errors.trailerGrossWeight = M.number;
    } else if (!parsed.scale) {
      errors.trailerGrossWeight = M.decimals;
    } else if (parsed.value <= 0 || parsed.value > MAX_WEIGHT_KG) {
      errors.trailerGrossWeight = M.trailerGrossWeight;
    }
  }

  return errors;
}

export const TRAILER_TYPES: readonly TrailerType[] = [
  'SEMI_TRAILER',
  'FULL_TRAILER',
  'OTHER',
];
export const TRANSMISSION_TYPES: readonly TransmissionType[] = [
  'MANUAL',
  'AUTOMATIC',
  'AUTOMATED_MANUAL',
];
export const SPECIAL_VEHICLE_TYPES: readonly SpecialVehicleType[] = [
  'OVERSIZE_OVERWEIGHT',
  'HAZARDOUS_GOODS',
  'VEHICLE_CARRIER',
  'LIVESTOCK',
  'OTHER',
];

/**
 * The specification for values that passed `validateSpecification`: every
 * property is sent, optional ones as `null`; texts collapsed as the API would
 * store them, trailer details only with a trailer.
 */
export function toSpecificationRequest(
  values: SpecificationValues,
): VehicleSpecificationRequest {
  const text = (input: string) => collapseWhitespace(input) || null;
  const decimal = (input: string) => parseDecimal(input)?.value ?? null;
  return {
    vehicleType: values.vehicleType,
    bodyType: values.bodyType || null,
    manufacturer: text(values.manufacturer),
    model: text(values.model),
    manufactureYear: values.manufactureYear.trim()
      ? Number(values.manufactureYear)
      : null,
    color: text(values.color),
    designGrossWeight: decimal(values.designGrossWeight) ?? 0,
    payloadCapacity: decimal(values.payloadCapacity) ?? 0,
    length: decimal(values.length) ?? 0,
    width: decimal(values.width) ?? 0,
    height: decimal(values.height) ?? 0,
    volume: values.volume.trim() ? decimal(values.volume) : null,
    hasTrailer: values.hasTrailer,
    trailerType: values.hasTrailer ? (values.trailerType as TrailerType) : null,
    trailerGrossWeight: values.hasTrailer
      ? decimal(values.trailerGrossWeight)
      : null,
    transmissionType: isCode(values.transmissionType, TRANSMISSION_TYPES)
      ? values.transmissionType
      : null,
    specialVehicleType: isCode(values.specialVehicleType, SPECIAL_VEHICLE_TYPES)
      ? values.specialVehicleType
      : null,
  };
}

/** Whether two specifications would store the same values. */
export function sameSpecification(
  a: VehicleSpecificationRequest,
  b: VehicleSpecificationRequest,
): boolean {
  return (Object.keys(a) as (keyof VehicleSpecificationRequest)[]).every(
    (key) => a[key] === b[key],
  );
}

function isCode<T extends string>(
  value: string,
  codes: readonly T[],
): value is T {
  return (codes as readonly string[]).includes(value);
}

function cents(value: number): number {
  return Math.round(value * 100);
}

/**
 * The form field a specification `errorCode` belongs to. Codes that name
 * several fields point at the first.
 */
export const SPECIFICATION_ERROR_FIELDS: Readonly<
  Record<string, SpecificationField>
> = {
  'Vehicle.VehicleTypeUnknown': 'vehicleType',
  'Vehicle.VehicleTypeInactive': 'vehicleType',
  'Vehicle.BodyTypeUnknown': 'bodyType',
  'Vehicle.BodyTypeRequired': 'bodyType',
  'Vehicle.BodyTypeNotAllowed': 'bodyType',
  'Vehicle.BodyTypeIncompatible': 'bodyType',
  'Vehicle.BodyTypeInactive': 'bodyType',
  'Vehicle.TrailerNotSupported': 'hasTrailer',
  'Vehicle.ManufactureYearInvalid': 'manufactureYear',
  'Vehicle.DesignGrossWeightInvalid': 'designGrossWeight',
  'Vehicle.PayloadCapacityInvalid': 'payloadCapacity',
  'Vehicle.DimensionsInvalid': 'length',
  'Vehicle.VolumeInvalid': 'volume',
  'Vehicle.TrailerInvalid': 'trailerType',
  'Vehicle.SpecificationInvalid': 'transmissionType',
};

/** Vietnamese messages of the specification `errorCode`s. */
export const SPECIFICATION_ERROR_MESSAGES: Readonly<Record<string, string>> = {
  'Vehicle.CodeInvalid':
    'Loại rơ moóc, hộp số hoặc loại xe chuyên dùng không hợp lệ.',
  'Vehicle.VehicleTypeUnknown':
    'Loại xe không còn trong danh mục. Vui lòng tải lại trang và chọn lại.',
  'Vehicle.VehicleTypeInactive': 'Loại xe này không còn được sử dụng.',
  'Vehicle.BodyTypeUnknown':
    'Loại thùng không còn trong danh mục. Vui lòng tải lại trang và chọn lại.',
  'Vehicle.BodyTypeRequired': M.bodyType,
  'Vehicle.BodyTypeNotAllowed':
    'Loại xe này không có thùng hàng; hãy để trống loại thùng.',
  'Vehicle.BodyTypeIncompatible': M.bodyTypeIncompatible,
  'Vehicle.BodyTypeInactive': 'Loại thùng này không còn được sử dụng.',
  'Vehicle.TrailerNotSupported': M.trailerNotSupported,
  'Vehicle.DescriptionInvalid': `Hãng sản xuất và mẫu xe tối đa ${TEXT_MAX_LENGTH} ký tự, màu sơn tối đa ${COLOR_MAX_LENGTH} ký tự.`,
  'Vehicle.ManufactureYearInvalid': 'Năm sản xuất không hợp lệ.',
  'Vehicle.DesignGrossWeightInvalid': M.designGrossWeight,
  'Vehicle.PayloadCapacityInvalid': M.payloadCapacity,
  'Vehicle.DimensionsInvalid':
    'Chiều dài (tối đa 50 m), chiều rộng và chiều cao (tối đa 10 m) phải lớn hơn 0, tối đa 2 chữ số thập phân.',
  'Vehicle.VolumeInvalid': M.volume,
  'Vehicle.TrailerInvalid':
    'Xe có rơ moóc cần loại rơ moóc và khối lượng rơ moóc lớn hơn 0.',
  'Vehicle.SpecificationInvalid':
    'Hộp số hoặc loại xe chuyên dùng không hợp lệ.',
};
