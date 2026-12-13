import { VehicleMasterData } from '@freight-platform/models';
import {
  anOrganization,
  someVehicleMasterData,
} from '@freight-platform/models/testing';
import {
  normalizeLicensePlate,
  parseDecimal,
  REGISTRATION_ERROR_FIELDS,
  REGISTRATION_ERROR_MESSAGES,
  REGISTRATION_FIELDS,
  RegistrationValues,
  selectableBodyTypes,
  selectableVehicleTypes,
  toRegisterVehicleRequest,
  utcToday,
  validateRegistration,
} from './vehicle-registration';

const ORG = '0193a8c0-0000-7000-8000-0000000000c1';
const SUSPENDED_ORG = '0193a8c0-0000-7000-8000-0000000000c2';
const TODAY = '2026-12-13';

/** Master data with an inactive type and a type without a trailer. */
const master: VehicleMasterData = {
  vehicleTypes: [
    ...someVehicleMasterData().vehicleTypes,
    {
      code: 'VAN',
      name: 'Xe van',
      isActive: true,
      requiresBodyType: false,
      supportsTrailer: false,
      compatibleBodyTypes: ['BOX'],
    },
    {
      code: 'OLD',
      name: 'Loại cũ',
      isActive: false,
      requiresBodyType: false,
      supportsTrailer: false,
      compatibleBodyTypes: [],
    },
  ],
  bodyTypes: someVehicleMasterData().bodyTypes,
};

const context = {
  masterData: master,
  organizations: [
    anOrganization({ id: ORG }),
    anOrganization({ id: SUSPENDED_ORG, status: 'SUSPENDED' }),
  ],
  today: TODAY,
};

/** A valid personal registration, without the optional fields. */
const valid: RegistrationValues = {
  licensePlate: '51C-123.45',
  ownerType: 'USER',
  ownerOrganizationId: '',
  ownershipStartDate: '2026-12-01',
  vehicleType: 'TRUCK',
  bodyType: 'BOX',
  manufacturer: '',
  model: '',
  manufactureYear: '',
  color: '',
  designGrossWeight: '15000',
  payloadCapacity: '8250,5',
  length: '9.5',
  width: '2,45',
  height: '3.2',
  volume: '',
  hasTrailer: false,
  trailerType: '',
  trailerGrossWeight: '',
  transmissionType: '',
  specialVehicleType: '',
};

const errorsOf = (changes: Partial<RegistrationValues>) =>
  validateRegistration({ ...valid, ...changes }, context);

describe('vehicle registration rules', () => {
  it('accepts a complete valid registration', () => {
    expect(errorsOf({})).toEqual({});
  });

  describe('licence plate (LicensePlateFormat.Normalize)', () => {
    it.each([
      ['51C-123.45', '51C12345'],
      [' 51c 12345 ', '51C12345'],
      ['29_a.000-01', '29A00001'],
      ['A1B2', 'A1B2'],
      ['AB12CD34EF56', 'AB12CD34EF56'],
    ])('normalizes %j to %j', (input, plate) => {
      expect(normalizeLicensePlate(input)).toBe(plate);
      expect(errorsOf({ licensePlate: input }).licensePlate).toBeUndefined();
    });

    it.each([
      ['A12', 'shorter than 4'],
      ['AB12CD34EF56G', 'longer than 12'],
      ['12345678', 'without a letter'],
      ['ABCDEFG', 'without a digit'],
      ['51C/12345', 'with another separator'],
      ['51Đ12345', 'with a non-ASCII letter'],
    ])('refuses %j (%s)', (input) => {
      expect(normalizeLicensePlate(input)).toBeNull();
      expect(errorsOf({ licensePlate: input }).licensePlate).toContain(
        '4–12 chữ cái',
      );
    });

    it('asks for a plate when it is blank', () => {
      expect(errorsOf({ licensePlate: '   ' }).licensePlate).toBe(
        'Vui lòng nhập biển số.',
      );
    });
  });

  describe('owner', () => {
    it('needs an owner type', () => {
      expect(errorsOf({ ownerType: '' }).ownerType).toBe(
        'Vui lòng chọn chủ sở hữu.',
      );
    });

    it('needs one of the caller’s organizations for an organization owner', () => {
      expect(errorsOf({ ownerType: 'ORGANIZATION' }).ownerOrganizationId).toBe(
        'Vui lòng chọn tổ chức sở hữu xe.',
      );
      expect(
        errorsOf({
          ownerType: 'ORGANIZATION',
          ownerOrganizationId: '0193a8c0-0000-7000-8000-0000000000ff',
        }).ownerOrganizationId,
      ).toBe('Vui lòng chọn tổ chức sở hữu xe.');
      expect(
        errorsOf({ ownerType: 'ORGANIZATION', ownerOrganizationId: ORG }),
      ).toEqual({});
    });

    it('refuses an organization that is not active (the API refuses it whatever the role)', () => {
      expect(
        errorsOf({
          ownerType: 'ORGANIZATION',
          ownerOrganizationId: SUSPENDED_ORG,
        }).ownerOrganizationId,
      ).toContain('không hoạt động');
    });
  });

  describe('ownership start date (not after today in UTC)', () => {
    it('accepts today and earlier days', () => {
      expect(errorsOf({ ownershipStartDate: TODAY })).toEqual({});
      expect(errorsOf({ ownershipStartDate: '1999-02-28' })).toEqual({});
    });

    it('refuses tomorrow', () => {
      expect(
        errorsOf({ ownershipStartDate: '2026-12-14' }).ownershipStartDate,
      ).toBe('Ngày bắt đầu sở hữu không được ở tương lai.');
    });

    it('needs a real date', () => {
      expect(errorsOf({ ownershipStartDate: '' }).ownershipStartDate).toBe(
        'Vui lòng chọn ngày bắt đầu sở hữu.',
      );
      expect(
        errorsOf({ ownershipStartDate: '2026-02-30' }).ownershipStartDate,
      ).toBe('Ngày không hợp lệ.');
    });

    it('takes today from the UTC calendar', () => {
      // 23:30 on 13 December in Hanoi (UTC+7) is still 13 December in UTC;
      // 06:30 on 14 December in Hanoi is 23:30 on 13 December in UTC.
      expect(utcToday(new Date('2026-12-13T23:30:00Z'))).toBe('2026-12-13');
      expect(utcToday(new Date('2026-12-14T06:30:00+07:00'))).toBe(
        '2026-12-13',
      );
    });
  });

  describe('vehicle and body types (master data)', () => {
    it('offers active vehicle types only', () => {
      expect(selectableVehicleTypes(master).map((t) => t.code)).toEqual([
        'TRUCK',
        'TRACTOR',
        'VAN',
      ]);
      expect(errorsOf({ vehicleType: 'OLD', bodyType: '' }).vehicleType).toBe(
        'Vui lòng chọn loại xe.',
      );
      expect(errorsOf({ vehicleType: '' }).vehicleType).toBeDefined();
    });

    it('offers the active compatible body types of the chosen type', () => {
      const truck = master.vehicleTypes[0];
      // FLATBED is compatible with TRUCK but inactive.
      expect(selectableBodyTypes(master, truck).map((b) => b.code)).toEqual([
        'BOX',
      ]);
      expect(selectableBodyTypes(master, master.vehicleTypes[1])).toHaveLength(
        0,
      );
      expect(selectableBodyTypes(master, undefined)).toHaveLength(0);
    });

    it('needs a body type when the type requires one', () => {
      expect(errorsOf({ bodyType: '' }).bodyType).toBe(
        'Loại xe này cần chọn loại thùng.',
      );
      expect(errorsOf({ vehicleType: 'VAN', bodyType: '' })).toEqual({});
    });

    it('refuses an inactive or incompatible body type', () => {
      expect(errorsOf({ bodyType: 'FLATBED' }).bodyType).toContain(
        'không lắp được',
      );
      expect(
        errorsOf({ vehicleType: 'TRACTOR', bodyType: 'BOX' }).bodyType,
      ).toContain('không lắp được');
    });
  });

  describe('description', () => {
    it('allows 100 characters for make and model, 50 for colour, once whitespace is collapsed', () => {
      expect(
        errorsOf({
          manufacturer: `  ${'a'.repeat(100)}  `,
          model: 'b'.repeat(100),
          color: 'c'.repeat(50),
        }),
      ).toEqual({});
      expect(
        errorsOf({
          manufacturer: 'a'.repeat(101),
          model: 'b'.repeat(101),
          color: 'c'.repeat(51),
        }),
      ).toEqual({
        manufacturer: 'Tối đa 100 ký tự.',
        model: 'Tối đa 100 ký tự.',
        color: 'Tối đa 50 ký tự.',
      });
    });

    it('accepts manufacture years 1950 through next year', () => {
      expect(errorsOf({ manufactureYear: '1950' })).toEqual({});
      expect(errorsOf({ manufactureYear: '2027' })).toEqual({});
      for (const year of ['1949', '2028', '20.5', 'abc', '-2000']) {
        expect(errorsOf({ manufactureYear: year }).manufactureYear).toBe(
          'Năm sản xuất là số nguyên từ 1950 đến 2027.',
        );
      }
    });
  });

  describe('weights and dimensions', () => {
    it('reads a dot or a comma as the decimal mark, with at most 2 decimals', () => {
      expect(parseDecimal('8250,5')).toEqual({ value: 8250.5, scale: true });
      expect(parseDecimal('2.45')).toEqual({ value: 2.45, scale: true });
      expect(parseDecimal('1.500')).toEqual({ value: 1.5, scale: true });
      expect(parseDecimal('1.234')?.scale).toBe(false);
      for (const text of ['15.000,5', '1e3', '-1', '', '1,2,3']) {
        expect(parseDecimal(text)).toBeNull();
      }
      expect(errorsOf({ width: '2.455' }).width).toBe(
        'Tối đa 2 chữ số thập phân.',
      );
      expect(errorsOf({ length: 'chín' }).length).toBe(
        'Vui lòng nhập một số, ví dụ 8250,5.',
      );
    });

    it('needs a design gross weight above 0 and at most 500 000 kg', () => {
      expect(errorsOf({ designGrossWeight: '500000' })).toEqual({});
      expect(
        errorsOf({ designGrossWeight: '0.01', payloadCapacity: '0' }),
      ).toEqual({});
      expect(errorsOf({ designGrossWeight: '0' }).designGrossWeight).toBe(
        'Khối lượng phải lớn hơn 0 và không quá 500.000 kg.',
      );
      expect(
        errorsOf({ designGrossWeight: '500000.01' }).designGrossWeight,
      ).toBeDefined();
      expect(errorsOf({ designGrossWeight: '' }).designGrossWeight).toBe(
        'Vui lòng nhập giá trị này.',
      );
    });

    it('needs a payload from 0 to the design gross weight', () => {
      expect(errorsOf({ payloadCapacity: '0' })).toEqual({});
      expect(errorsOf({ payloadCapacity: '15000' })).toEqual({});
      expect(errorsOf({ payloadCapacity: '15000.01' }).payloadCapacity).toBe(
        'Tải trọng phải từ 0 đến khối lượng toàn bộ thiết kế.',
      );
    });

    it('limits length to 50 m, width and height to 10 m, all above 0', () => {
      expect(errorsOf({ length: '50', width: '10', height: '10' })).toEqual({});
      expect(
        errorsOf({ length: '50.01', width: '0', height: '10.01' }),
      ).toEqual({
        length: 'Chiều dài phải lớn hơn 0 và không quá 50 m.',
        width: 'Chiều rộng phải lớn hơn 0 và không quá 10 m.',
        height: 'Chiều cao phải lớn hơn 0 và không quá 10 m.',
      });
    });

    it('accepts a volume above 0 up to exactly length × width × height', () => {
      // 9.5 × 2.45 × 3.2 = 74.48
      expect(errorsOf({ volume: '74,48' })).toEqual({});
      expect(errorsOf({ volume: '74.49' }).volume).toBe(
        'Thể tích phải lớn hơn 0 và không quá chiều dài × chiều rộng × chiều cao.',
      );
      expect(errorsOf({ volume: '0' }).volume).toBeDefined();
      // 0.1 × 0.2 × 0.3 = 0.006: the smallest volume, 0.01, is too big.
      expect(
        errorsOf({ length: '0.1', width: '0.2', height: '0.3', volume: '0.01' })
          .volume,
      ).toBeDefined();
    });
  });

  describe('trailer', () => {
    it('needs a trailer type and weight exactly when there is a trailer', () => {
      expect(errorsOf({ hasTrailer: true })).toEqual({
        trailerType: 'Vui lòng chọn loại rơ moóc.',
        trailerGrossWeight: 'Vui lòng nhập giá trị này.',
      });
      expect(
        errorsOf({
          hasTrailer: true,
          trailerType: 'SEMI_TRAILER',
          trailerGrossWeight: '500000',
        }),
      ).toEqual({});
      expect(
        errorsOf({
          hasTrailer: true,
          trailerType: 'BOAT',
          trailerGrossWeight: '0',
        }),
      ).toEqual({
        trailerType: 'Vui lòng chọn loại rơ moóc.',
        trailerGrossWeight:
          'Khối lượng rơ moóc phải lớn hơn 0 và không quá 500.000 kg.',
      });
    });

    it('refuses a trailer on a type that does not support one', () => {
      expect(
        errorsOf({ vehicleType: 'VAN', bodyType: '', hasTrailer: true }),
      ).toEqual({ hasTrailer: 'Loại xe này không đăng ký kèm rơ moóc.' });
    });
  });

  describe('the request', () => {
    it('sends every property for a personal vehicle, optional ones as null', () => {
      expect(toRegisterVehicleRequest(valid)).toEqual({
        licensePlate: '51C12345',
        specification: {
          vehicleType: 'TRUCK',
          bodyType: 'BOX',
          manufacturer: null,
          model: null,
          manufactureYear: null,
          color: null,
          designGrossWeight: 15000,
          payloadCapacity: 8250.5,
          length: 9.5,
          width: 2.45,
          height: 3.2,
          volume: null,
          hasTrailer: false,
          trailerType: null,
          trailerGrossWeight: null,
          transmissionType: null,
          specialVehicleType: null,
        },
        ownerType: 'USER',
        ownerOrganizationId: null,
        ownershipStartDate: '2026-12-01',
      });
    });

    it('sends the organization, the trailer and the optional values for an organization vehicle', () => {
      const request = toRegisterVehicleRequest({
        ...valid,
        ownerType: 'ORGANIZATION',
        ownerOrganizationId: ORG,
        manufacturer: '  Hino   Motors ',
        model: 'FL8',
        manufactureYear: '2022',
        color: 'Trắng',
        volume: '52,75',
        hasTrailer: true,
        trailerType: 'SEMI_TRAILER',
        trailerGrossWeight: '12000',
        transmissionType: 'AUTOMATIC',
        specialVehicleType: 'LIVESTOCK',
      });
      expect(request.ownerType).toBe('ORGANIZATION');
      expect(request.ownerOrganizationId).toBe(ORG);
      expect(request.specification).toMatchObject({
        manufacturer: 'Hino Motors',
        model: 'FL8',
        manufactureYear: 2022,
        color: 'Trắng',
        volume: 52.75,
        hasTrailer: true,
        trailerType: 'SEMI_TRAILER',
        trailerGrossWeight: 12000,
        transmissionType: 'AUTOMATIC',
        specialVehicleType: 'LIVESTOCK',
      });
    });

    it('never sends an organization id for a personal vehicle, nor trailer values without a trailer', () => {
      const request = toRegisterVehicleRequest({
        ...valid,
        ownerOrganizationId: ORG,
        trailerType: 'OTHER',
        trailerGrossWeight: '10',
      });
      expect(request.ownerOrganizationId).toBeNull();
      expect(request.specification.trailerType).toBeNull();
      expect(request.specification.trailerGrossWeight).toBeNull();
    });
  });

  it('maps every field errorCode to a form field with a message', () => {
    for (const [code, field] of Object.entries(REGISTRATION_ERROR_FIELDS)) {
      expect(REGISTRATION_FIELDS).toContain(field);
      expect(REGISTRATION_ERROR_MESSAGES[code]).toBeTruthy();
    }
  });
});
