import { VehicleMasterData } from '@freight-platform/models';
import {
  aVehicle,
  someVehicleMasterData,
} from '@freight-platform/models/testing';
import {
  formatDecimalInput,
  sameSpecification,
  selectableBodyTypes,
  selectableVehicleTypes,
  SPECIFICATION_ERROR_FIELDS,
  SPECIFICATION_ERROR_MESSAGES,
  specificationValuesOf,
  toSpecificationRequest,
  validateSpecification,
} from './vehicle-specification';

/** TRUCK (BOX, inactive FLATBED), TRACTOR (no body), inactive OLD (BOX). */
const data: VehicleMasterData = {
  vehicleTypes: [
    ...someVehicleMasterData().vehicleTypes,
    {
      code: 'OLD',
      name: 'Loại cũ',
      isActive: false,
      requiresBodyType: true,
      supportsTrailer: false,
      compatibleBodyTypes: ['BOX', 'FLATBED'],
    },
  ],
  bodyTypes: someVehicleMasterData().bodyTypes,
};

const today = '2026-12-13';
const values = specificationValuesOf(aVehicle());

describe('vehicle specification rules (shared by register and update)', () => {
  describe('choosable master data', () => {
    it('offers active types only for a new vehicle', () => {
      expect(selectableVehicleTypes(data).map((t) => t.code)).toEqual([
        'TRUCK',
        'TRACTOR',
      ]);
    });

    it('adds the vehicle’s own inactive type, in master-data order', () => {
      expect(
        selectableVehicleTypes(data, {
          vehicleType: 'OLD',
          bodyType: null,
        }).map((t) => t.code),
      ).toEqual(['TRUCK', 'TRACTOR', 'OLD']);
    });

    it('adds the vehicle’s own inactive body only where the type accepts it', () => {
      const truck = data.vehicleTypes[0];
      const tractor = data.vehicleTypes[1];
      const current = { vehicleType: 'TRUCK', bodyType: 'FLATBED' };
      expect(selectableBodyTypes(data, truck).map((b) => b.code)).toEqual([
        'BOX',
      ]);
      expect(
        selectableBodyTypes(data, truck, current).map((b) => b.code),
      ).toEqual(['BOX', 'FLATBED']);
      expect(selectableBodyTypes(data, tractor, current)).toEqual([]);
    });
  });

  describe('validateSpecification with the current classification', () => {
    it('accepts an inactive type when it is the vehicle’s own (VehicleClassification)', () => {
      const old = { ...values, vehicleType: 'OLD', bodyType: 'BOX' };
      expect(validateSpecification(old, { masterData: data, today })).toEqual({
        vehicleType: 'Vui lòng chọn loại xe.',
      });
      expect(
        validateSpecification(old, {
          masterData: data,
          today,
          current: { vehicleType: 'OLD', bodyType: 'BOX' },
        }),
      ).toEqual({});
    });

    it('accepts an inactive body when it is the vehicle’s own, even after a type change', () => {
      const onOld = { ...values, vehicleType: 'OLD', bodyType: 'FLATBED' };
      const context = {
        masterData: data,
        today,
        current: { vehicleType: 'OLD', bodyType: 'FLATBED' },
      };
      expect(validateSpecification(onOld, context)).toEqual({});
      // The API compares the body with the vehicle's, whatever the type.
      expect(
        validateSpecification({ ...onOld, vehicleType: 'TRUCK' }, context),
      ).toEqual({});
    });

    it('still requires compatibility for the vehicle’s own body', () => {
      expect(
        validateSpecification(
          { ...values, vehicleType: 'TRACTOR', bodyType: 'FLATBED' },
          {
            masterData: data,
            today,
            current: { vehicleType: 'TRUCK', bodyType: 'FLATBED' },
          },
        ).bodyType,
      ).toBe('Loại thùng này không lắp được cho loại xe đã chọn.');
    });

    it('refuses an inactive body the vehicle does not have', () => {
      expect(
        validateSpecification(
          { ...values, bodyType: 'FLATBED' },
          {
            masterData: data,
            today,
            current: { vehicleType: 'TRUCK', bodyType: 'BOX' },
          },
        ).bodyType,
      ).toBe('Loại thùng này không lắp được cho loại xe đã chọn.');
    });

    it('refuses a trailer on the kept type when it takes none', () => {
      expect(
        validateSpecification(
          {
            ...values,
            vehicleType: 'OLD',
            hasTrailer: true,
            trailerType: 'OTHER',
            trailerGrossWeight: '1000',
          },
          {
            masterData: data,
            today,
            current: { vehicleType: 'OLD', bodyType: 'BOX' },
          },
        ).hasTrailer,
      ).toBe('Loại xe này không đăng ký kèm rơ moóc.');
    });
  });

  describe('form values of a vehicle', () => {
    it('writes numbers with a decimal comma and nulls as empty text', () => {
      expect(formatDecimalInput(8250.5)).toBe('8250,5');
      expect(formatDecimalInput(15000)).toBe('15000');
      expect(formatDecimalInput(null)).toBe('');
      expect(
        specificationValuesOf(
          aVehicle({
            manufactureYear: 2022,
            volume: null,
            transmissionType: null,
          }),
        ),
      ).toMatchObject({
        manufactureYear: '2022',
        volume: '',
        transmissionType: '',
        payloadCapacity: '8000',
      });
    });

    it('round-trips to the same specification', () => {
      const vehicle = aVehicle({
        payloadCapacity: 8250.5,
        volume: 52.75,
        hasTrailer: true,
        trailerType: 'FULL_TRAILER',
        trailerGrossWeight: 1200.25,
        manufacturer: 'Hino',
      });
      const request = toSpecificationRequest(specificationValuesOf(vehicle));
      expect(request).toMatchObject({
        payloadCapacity: 8250.5,
        volume: 52.75,
        trailerType: 'FULL_TRAILER',
        trailerGrossWeight: 1200.25,
        manufacturer: 'Hino',
      });
      expect(Object.keys(request)).toHaveLength(17);
    });

    it('leaves out trailer details without a trailer', () => {
      expect(
        specificationValuesOf(
          aVehicle({
            hasTrailer: false,
            trailerType: 'OTHER',
            trailerGrossWeight: 10,
          }),
        ),
      ).toMatchObject({ trailerType: '', trailerGrossWeight: '' });
    });
  });

  describe('sameSpecification', () => {
    it('compares every stored value', () => {
      const a = toSpecificationRequest(values);
      expect(sameSpecification(a, { ...a })).toBe(true);
      expect(sameSpecification(a, { ...a, color: 'Đỏ' })).toBe(false);
      expect(sameSpecification(a, { ...a, volume: 1 })).toBe(false);
      expect(sameSpecification(a, { ...a, hasTrailer: true })).toBe(false);
    });
  });

  it('maps every specification errorCode with a field to a message', () => {
    for (const code of Object.keys(SPECIFICATION_ERROR_FIELDS)) {
      expect(SPECIFICATION_ERROR_MESSAGES[code]).toBeTruthy();
    }
  });
});
