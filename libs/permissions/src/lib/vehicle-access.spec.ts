import { Vehicle, VehiclePermissions } from '@freight-platform/models';
import {
  aVehicle,
  MANAGER_VEHICLE_PERMISSIONS,
  READ_VEHICLE_PERMISSIONS,
} from '@freight-platform/models/testing';
import { vehicleAllows } from './vehicle-access';

const P = VehiclePermissions;
const ALL = Object.values(P);

describe('VehiclePermissions', () => {
  it('holds exactly the backend codes, in VehiclePermissions.All order', () => {
    expect(ALL).toEqual([
      'VEHICLES.VEHICLE.READ',
      'VEHICLES.VEHICLE.MANAGE',
      'VEHICLES.DOCUMENT.READ',
      'VEHICLES.OWNERSHIP.MANAGE',
      'VEHICLES.AGREEMENT.READ',
      'VEHICLES.AGREEMENT.MANAGE',
    ]);
  });
});

describe('vehicleAllows', () => {
  it.each(ALL)('allows %s when the vehicle lists it, and only then', (code) => {
    expect(vehicleAllows(aVehicle({ permissions: [code] }), code)).toBe(true);
    for (const other of ALL.filter((p) => p !== code)) {
      expect(vehicleAllows(aVehicle({ permissions: [code] }), other)).toBe(
        false,
      );
    }
  });

  it('refuses a permission that is not listed', () => {
    const vehicle = aVehicle({ permissions: READ_VEHICLE_PERMISSIONS });
    expect(vehicleAllows(vehicle, P.VehicleManage)).toBe(false);
  });

  it('refuses everything with an empty list', () => {
    const vehicle = aVehicle({ permissions: [] });
    for (const code of ALL) {
      expect(vehicleAllows(vehicle, code)).toBe(false);
    }
  });

  it('refuses everything when permissions are missing or malformed at runtime', () => {
    const withoutPermissions: Record<string, unknown> = { ...aVehicle() };
    delete withoutPermissions['permissions'];
    const missing = withoutPermissions as unknown as Vehicle;
    const malformed = {
      ...aVehicle(),
      permissions: 'VEHICLES.VEHICLE.MANAGE',
    } as unknown as Vehicle;
    const nulled = { ...aVehicle(), permissions: null } as unknown as Vehicle;
    for (const vehicle of [missing, malformed, nulled, null, undefined]) {
      expect(vehicleAllows(vehicle, P.VehicleRead)).toBe(false);
    }
  });

  it('refuses when no permission is asked for', () => {
    expect(vehicleAllows(aVehicle())).toBe(false);
  });

  it('grants nothing for an unknown code, and an unknown listed code grants no known one', () => {
    const vehicle = aVehicle({ permissions: ['VEHICLES.FUTURE.CODE'] });
    expect(vehicleAllows(vehicle, 'VEHICLES.FUTURE.CODE')).toBe(true);
    expect(vehicleAllows(vehicle, 'VEHICLES.SOMETHING.ELSE')).toBe(false);
    for (const code of ALL) {
      expect(vehicleAllows(vehicle, code)).toBe(false);
    }
  });

  it('matches codes exactly: case, prefixes and wildcards grant nothing', () => {
    const vehicle = aVehicle({ permissions: [P.VehicleManage] });
    expect(vehicleAllows(vehicle, 'vehicles.vehicle.manage')).toBe(false);
    expect(vehicleAllows(vehicle, 'VEHICLES.VEHICLE')).toBe(false);
    expect(
      vehicleAllows(aVehicle({ permissions: ['VEHICLES.*'] }), P.VehicleRead),
    ).toBe(false);
  });

  it('needs every permission when several are asked for', () => {
    const vehicle = aVehicle({ permissions: [P.VehicleRead, P.VehicleManage] });
    expect(vehicleAllows(vehicle, P.VehicleRead, P.VehicleManage)).toBe(true);
    expect(vehicleAllows(vehicle, P.VehicleManage, P.OwnershipManage)).toBe(
      false,
    );
  });

  it('follows the list, not the relation: a MANAGER and an OPERATOR example', () => {
    const manager = aVehicle({
      relation: 'MANAGER',
      permissions: MANAGER_VEHICLE_PERMISSIONS,
    });
    expect(ALL.every((code) => vehicleAllows(manager, code))).toBe(true);

    const operator = aVehicle({
      relation: 'OPERATOR',
      permissions: READ_VEHICLE_PERMISSIONS,
    });
    expect(
      vehicleAllows(operator, P.VehicleRead, P.DocumentRead, P.AgreementRead),
    ).toBe(true);
    expect(vehicleAllows(operator, P.VehicleManage)).toBe(false);
    expect(vehicleAllows(operator, P.AgreementManage)).toBe(false);

    // A MANAGER relation with an empty list (e.g. a role without rights) grants nothing.
    expect(
      vehicleAllows(
        aVehicle({ relation: 'MANAGER', permissions: [] }),
        P.VehicleRead,
      ),
    ).toBe(false);
  });

  it('does not look at the status: a decommissioned vehicle keeps its listed permissions', () => {
    const vehicle = aVehicle({
      status: 'DECOMMISSIONED',
      permissions: MANAGER_VEHICLE_PERMISSIONS,
    });
    // Whether an action applies to a decommissioned vehicle is decided by the
    // action (later steps), not by this helper.
    expect(vehicleAllows(vehicle, P.VehicleManage)).toBe(true);
    expect(vehicleAllows(vehicle, P.OwnershipManage)).toBe(true);
  });

  it('allows only reading for a vehicle of a suspended organization', () => {
    // The API lists manage codes only while the managing party is active.
    const vehicle = aVehicle({
      relation: 'MANAGER',
      permissions: READ_VEHICLE_PERMISSIONS,
    });
    expect(vehicleAllows(vehicle, P.VehicleRead)).toBe(true);
    expect(vehicleAllows(vehicle, P.DocumentRead)).toBe(true);
    expect(vehicleAllows(vehicle, P.AgreementRead)).toBe(true);
    for (const code of [
      P.VehicleManage,
      P.OwnershipManage,
      P.AgreementManage,
    ]) {
      expect(vehicleAllows(vehicle, code)).toBe(false);
    }
  });
});

/**
 * Ownership (claims, transfers, withdrawals) is managed with
 * `VEHICLES.OWNERSHIP.MANAGE` alone, as `OwnershipHandler` checks it
 * (`ForManagerChangeAsync`); FreightPlatformBE has no ownership read code.
 */
describe('ownership management', () => {
  it('has no ownership read code: the backend defines none', () => {
    expect(Object.keys(P)).not.toContain('OwnershipRead');
    expect(
      ALL.filter((code) => code.startsWith('VEHICLES.OWNERSHIP.')),
    ).toEqual(['VEHICLES.OWNERSHIP.MANAGE']);
  });

  it('is allowed only by VEHICLES.OWNERSHIP.MANAGE in the vehicle’s list', () => {
    expect(
      vehicleAllows(
        aVehicle({ permissions: [P.OwnershipManage] }),
        P.OwnershipManage,
      ),
    ).toBe(true);
  });

  it('is not allowed by VEHICLE.MANAGE (an organization MANAGER’s list)', () => {
    const manager = aVehicle({
      relation: 'MANAGER',
      permissions: [
        P.VehicleRead,
        P.VehicleManage,
        P.DocumentRead,
        P.AgreementRead,
      ],
    });
    expect(vehicleAllows(manager, P.VehicleManage)).toBe(true);
    expect(vehicleAllows(manager, P.OwnershipManage)).toBe(false);
  });

  it('is not allowed for an operator, whatever it reads', () => {
    const operator = aVehicle({
      relation: 'OPERATOR',
      permissions: READ_VEHICLE_PERMISSIONS,
    });
    expect(vehicleAllows(operator, P.OwnershipManage)).toBe(false);
  });

  it('follows the list, never the relation, status or ownership state', () => {
    // An OPERATOR relation with the code listed: the list decides.
    expect(
      vehicleAllows(
        aVehicle({
          relation: 'OPERATOR',
          status: 'INACTIVE',
          ownershipStatus: 'NOT_VERIFIED',
          permissions: [P.OwnershipManage],
        }),
        P.OwnershipManage,
      ),
    ).toBe(true);
    // A MANAGER of a VERIFIED vehicle without it: nothing.
    expect(
      vehicleAllows(
        aVehicle({
          relation: 'MANAGER',
          ownershipStatus: 'VERIFIED',
          permissions: READ_VEHICLE_PERMISSIONS,
        }),
        P.OwnershipManage,
      ),
    ).toBe(false);
  });

  it.each([
    ['missing', undefined],
    ['null', null],
    ['a string', 'VEHICLES.OWNERSHIP.MANAGE'],
    ['an object', { 'VEHICLES.OWNERSHIP.MANAGE': true }],
    ['differently cased', ['vehicles.ownership.manage']],
    ['a wildcard', ['VEHICLES.OWNERSHIP.*', 'VEHICLES.*']],
  ])('grants nothing when the list is %s', (_, permissions) => {
    const vehicle = {
      ...aVehicle(),
      permissions,
    } as unknown as Vehicle;
    expect(vehicleAllows(vehicle, P.OwnershipManage)).toBe(false);
  });
});
