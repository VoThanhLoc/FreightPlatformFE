import { HttpErrorResponse } from '@angular/common/http';
import {
  describeApiError,
  SessionUnavailableError,
} from '@freight-platform/api';
import {
  Vehicle,
  VehiclePermissions,
  VehicleStatus,
} from '@freight-platform/models';
import {
  aVehicle,
  MANAGER_VEHICLE_PERMISSIONS,
  READ_VEHICLE_PERMISSIONS,
} from '@freight-platform/models/testing';
import {
  VEHICLE_STATUS_ERROR_MESSAGES,
  vehicleStatusActions,
  vehicleStatusChangeSummary,
  vehicleStatusOutcomeUnknown,
} from './vehicle-status-actions';

const targets = (vehicle: Vehicle) =>
  vehicleStatusActions(vehicle).map((action) => action.target);
const P = VehiclePermissions;

describe('vehicleStatusActions', () => {
  it.each<[VehicleStatus, readonly string[], VehicleStatus[]]>([
    ['ACTIVE', MANAGER_VEHICLE_PERMISSIONS, ['INACTIVE', 'DECOMMISSIONED']],
    ['INACTIVE', MANAGER_VEHICLE_PERMISSIONS, ['ACTIVE', 'DECOMMISSIONED']],
    ['DECOMMISSIONED', MANAGER_VEHICLE_PERMISSIONS, []],
    ['ACTIVE', [P.VehicleManage], ['INACTIVE']],
    ['INACTIVE', [P.VehicleManage], ['ACTIVE']],
    ['ACTIVE', [P.OwnershipManage], ['DECOMMISSIONED']],
    ['INACTIVE', [P.OwnershipManage], ['DECOMMISSIONED']],
    ['DECOMMISSIONED', [P.OwnershipManage], []],
    ['ACTIVE', READ_VEHICLE_PERMISSIONS, []],
    ['INACTIVE', [], []],
  ])('%s with %j offers %j', (status, permissions, expected) => {
    expect(targets(aVehicle({ status, permissions }))).toEqual(expected);
  });

  it('never offers the current status or a transition the API refuses', () => {
    for (const status of ['ACTIVE', 'INACTIVE'] as const) {
      const offered = targets(aVehicle({ status }));
      expect(offered).not.toContain(status);
    }
  });

  it('decides from the permissions only, never from the relation', () => {
    expect(
      targets(
        aVehicle({
          relation: 'MANAGER',
          permissions: READ_VEHICLE_PERMISSIONS,
        }),
      ),
    ).toEqual([]);
    expect(
      targets(
        aVehicle({
          relation: 'OPERATOR',
          permissions: MANAGER_VEHICLE_PERMISSIONS,
        }),
      ),
    ).toEqual(['INACTIVE', 'DECOMMISSIONED']);
  });

  it('grants nothing for unknown, differently cased or missing permissions', () => {
    expect(
      targets(
        aVehicle({
          permissions: ['VEHICLES.VEHICLE.manage', 'VEHICLES.*', 'MANAGE'],
        }),
      ),
    ).toEqual([]);
    const missing: Record<string, unknown> = { ...aVehicle() };
    delete missing['permissions'];
    expect(targets(missing as unknown as Vehicle)).toEqual([]);
  });

  it('offers nothing for a status it does not know', () => {
    expect(targets(aVehicle({ status: 'RETIRED' as VehicleStatus }))).toEqual(
      [],
    );
  });

  it('marks only decommissioning as a final, danger action', () => {
    const actions = vehicleStatusActions(aVehicle({ status: 'ACTIVE' }));
    expect(actions.map((a) => [a.target, a.danger])).toEqual([
      ['INACTIVE', false],
      ['DECOMMISSIONED', true],
    ]);
    expect(actions[1].effect).toContain('không thể hoàn tác');
  });
});

describe('vehicleStatusChangeSummary', () => {
  it('names both statuses in Vietnamese', () => {
    expect(vehicleStatusChangeSummary('INACTIVE', 'DECOMMISSIONED')).toBe(
      'Trạng thái hiện tại: Ngừng hoạt động. Trạng thái mới: Đã thanh lý.',
    );
  });
});

describe('vehicleStatusOutcomeUnknown', () => {
  const describe_ = (cause: unknown) =>
    describeApiError(cause, { messages: VEHICLE_STATUS_ERROR_MESSAGES });
  const httpError = (status: number, url: string) =>
    new HttpErrorResponse({ status, url, error: null });
  const statusUrl = '/api/vehicles/0193a8c0-0000-7000-8000-0000000000f1/status';

  it.each([0, 500, 502, 503])(
    'is unknown after a %s of the status request itself',
    (status) => {
      expect(
        vehicleStatusOutcomeUnknown(describe_(httpError(status, statusUrl))),
      ).toBe(true);
    },
  );

  it('is known (never sent) when the session could not be renewed', () => {
    expect(
      vehicleStatusOutcomeUnknown(describe_(new SessionUnavailableError())),
    ).toBe(false);
  });

  it('is known when another request (the refresh) failed', () => {
    expect(
      vehicleStatusOutcomeUnknown(
        describe_(httpError(503, '/api/auth/refresh-token')),
      ),
    ).toBe(false);
  });

  it.each([400, 403, 404, 409, 422, 429])('is known after a %s', (status) => {
    expect(
      vehicleStatusOutcomeUnknown(describe_(httpError(status, statusUrl))),
    ).toBe(false);
  });
});
