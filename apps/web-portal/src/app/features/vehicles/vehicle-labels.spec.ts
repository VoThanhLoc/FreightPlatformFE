import {
  VehicleAgreementStatuses,
  VehicleAgreementTypes,
} from '@freight-platform/models';
import {
  formatVehicleDate,
  VEHICLE_AGREEMENT_STATUS_LABELS,
  VEHICLE_AGREEMENT_STATUS_SEVERITIES,
  VEHICLE_AGREEMENT_TYPE_LABELS,
  VEHICLE_OWNERSHIP_CLAIM_TYPE_LABELS,
  VEHICLE_OWNERSHIP_STATUS_LABELS,
  VEHICLE_OWNERSHIP_STATUS_SEVERITIES,
  VEHICLE_PARTY_TYPE_LABELS,
  vehicleLabelOf,
} from './vehicle-labels';

describe('vehicle ownership labels', () => {
  it('labels every ownership record status in Vietnamese', () => {
    expect(VEHICLE_OWNERSHIP_STATUS_LABELS).toEqual({
      PENDING_VERIFICATION: 'Chờ xác minh',
      VERIFIED: 'Đã xác minh',
      REJECTED: 'Bị từ chối',
      CANCELLED: 'Đã hủy',
      ENDED: 'Đã kết thúc',
    });
    expect(Object.keys(VEHICLE_OWNERSHIP_STATUS_SEVERITIES)).toEqual(
      Object.keys(VEHICLE_OWNERSHIP_STATUS_LABELS),
    );
  });

  it('labels claim types and owner types, and keeps unknown codes as they are', () => {
    expect(
      vehicleLabelOf(VEHICLE_OWNERSHIP_CLAIM_TYPE_LABELS, 'TRANSFER'),
    ).toBe('Chuyển nhượng');
    expect(vehicleLabelOf(VEHICLE_PARTY_TYPE_LABELS, 'ORGANIZATION')).toBe(
      'Tổ chức',
    );
    expect(vehicleLabelOf(VEHICLE_PARTY_TYPE_LABELS, 'ROBOT')).toBe('ROBOT');
  });
});

describe('vehicle operating agreement labels', () => {
  it('labels every agreement status, in lifecycle order, with a severity each', () => {
    expect(Object.keys(VEHICLE_AGREEMENT_STATUS_LABELS)).toEqual([
      ...VehicleAgreementStatuses,
    ]);
    expect(VEHICLE_AGREEMENT_STATUS_LABELS).toEqual({
      DRAFT: 'Bản nháp',
      PENDING_VERIFICATION: 'Chờ xác minh',
      ACTIVE: 'Đang hiệu lực',
      EXPIRED: 'Hết hạn',
      TERMINATED: 'Đã chấm dứt',
      REJECTED: 'Bị từ chối',
    });
    expect(Object.keys(VEHICLE_AGREEMENT_STATUS_SEVERITIES)).toEqual([
      ...VehicleAgreementStatuses,
    ]);
  });

  it('labels every agreement type, and keeps an unknown one as it is', () => {
    expect(Object.keys(VEHICLE_AGREEMENT_TYPE_LABELS)).toEqual([
      ...VehicleAgreementTypes,
    ]);
    expect(vehicleLabelOf(VEHICLE_AGREEMENT_TYPE_LABELS, 'LEASE')).toBe(
      'Cho thuê xe',
    );
    expect(vehicleLabelOf(VEHICLE_AGREEMENT_TYPE_LABELS, 'CHARTER')).toBe(
      'CHARTER',
    );
  });
});

describe('formatVehicleDate', () => {
  it('shows the calendar date itself, never shifted by a time zone', () => {
    expect(formatVehicleDate('2026-01-01')).toBe('1 thg 1, 2026');
    expect(formatVehicleDate('2025-12-31')).toBe('31 thg 12, 2025');
    expect(formatVehicleDate('2024-02-29')).toBe('29 thg 2, 2024');
  });

  it('leaves anything that is not a real date-only value as it is', () => {
    expect(formatVehicleDate('2025-02-30')).toBe('2025-02-30');
    expect(formatVehicleDate('2026-01-01T00:00:00Z')).toBe(
      '2026-01-01T00:00:00Z',
    );
    expect(formatVehicleDate('')).toBe('');
  });
});
