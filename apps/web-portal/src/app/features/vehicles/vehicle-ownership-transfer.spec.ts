import { HttpErrorResponse } from '@angular/common/http';
import {
  describeApiError,
  SessionUnavailableError,
} from '@freight-platform/api';
import { Vehicle, VehiclePermissions } from '@freight-platform/models';
import { aVehicle, aVehicleOwnership } from '@freight-platform/models/testing';
import { ownershipClaimOutcomeUnknown } from './vehicle-ownership-claim';
import {
  nextDate,
  OWNERSHIP_TRANSFER_MESSAGES as M,
  ownershipTransferOutcomeUnknown,
  toTransferOwnershipRequest,
  transferDateRange,
  validateOwnershipTransferDate,
  validateOwnershipTransferOwner,
  vehicleOwnershipTransferAllowed,
} from './vehicle-ownership-transfer';

const ALL = Object.values(VehiclePermissions);
const USER_ID = '0193a8c0-0000-7000-8000-0000000000a9';
const ORG_ID = '0193a8c0-0000-7000-8000-0000000000c1';
const transferable = (overrides: Partial<Vehicle> = {}) =>
  aVehicle({
    status: 'ACTIVE',
    ownershipStatus: 'VERIFIED',
    permissions: ALL,
    ...overrides,
  });

describe('vehicleOwnershipTransferAllowed', () => {
  it('allows it with VEHICLES.OWNERSHIP.MANAGE, a verified owner, ACTIVE or INACTIVE', () => {
    expect(vehicleOwnershipTransferAllowed(transferable())).toBe(true);
    expect(
      vehicleOwnershipTransferAllowed(transferable({ status: 'INACTIVE' })),
    ).toBe(true);
    expect(
      vehicleOwnershipTransferAllowed(
        transferable({ permissions: [VehiclePermissions.OwnershipManage] }),
      ),
    ).toBe(true);
  });

  it('needs exactly VEHICLES.OWNERSHIP.MANAGE, whatever the relation', () => {
    const without = ALL.filter((p) => p !== VehiclePermissions.OwnershipManage);
    for (const relation of ['MANAGER', 'OPERATOR'] as const) {
      expect(
        vehicleOwnershipTransferAllowed(
          transferable({ permissions: without, relation }),
        ),
      ).toBe(false);
    }
  });

  it('allows nothing for missing or malformed permissions', () => {
    for (const permissions of [undefined, null, 'VEHICLES.OWNERSHIP.MANAGE']) {
      expect(
        vehicleOwnershipTransferAllowed(
          transferable({ permissions: permissions as unknown as string[] }),
        ),
      ).toBe(false);
    }
    expect(vehicleOwnershipTransferAllowed(null)).toBe(false);
  });

  it('allows nothing without a verified owner', () => {
    for (const ownershipStatus of [
      'NOT_VERIFIED',
      'PENDING_VERIFICATION',
    ] as const) {
      expect(
        vehicleOwnershipTransferAllowed(transferable({ ownershipStatus })),
      ).toBe(false);
    }
  });

  it('allows nothing for a decommissioned vehicle or an unknown status', () => {
    expect(
      vehicleOwnershipTransferAllowed(
        transferable({ status: 'DECOMMISSIONED' }),
      ),
    ).toBe(false);
    expect(
      vehicleOwnershipTransferAllowed(
        transferable({ status: 'SCRAPPED' as Vehicle['status'] }),
      ),
    ).toBe(false);
  });
});

describe('transfer dates', () => {
  it('counts calendar days, across months, years and leap days', () => {
    expect(nextDate('2026-01-31')).toBe('2026-02-01');
    expect(nextDate('2026-12-31')).toBe('2027-01-01');
    expect(nextDate('2028-02-28')).toBe('2028-02-29');
    expect(nextDate('2026-02-28')).toBe('2026-03-01');
  });

  it('accepts from the day after the current start to today (UTC), both included', () => {
    const range = transferDateRange('2026-06-01', '2026-12-14');
    expect(range).toEqual({ min: '2026-06-02', max: '2026-12-14' });
    expect(validateOwnershipTransferDate('2026-06-02', range)).toBeNull();
    expect(validateOwnershipTransferDate('2026-12-14', range)).toBeNull();
    expect(validateOwnershipTransferDate('2026-06-01', range)).toBe(
      M.dateTooEarly,
    );
    expect(validateOwnershipTransferDate('2025-01-01', range)).toBe(
      M.dateTooEarly,
    );
    expect(validateOwnershipTransferDate('2026-12-15', range)).toBe(
      M.dateFuture,
    );
  });

  it('requires a real yyyy-MM-dd date', () => {
    const range = transferDateRange('2026-06-01', '2026-12-14');
    expect(validateOwnershipTransferDate('', range)).toBe(M.dateRequired);
    expect(validateOwnershipTransferDate('  ', range)).toBe(M.dateRequired);
    for (const value of ['2026-02-30', '14/12/2026', '2026-12-1', 'x']) {
      expect(validateOwnershipTransferDate(value, range)).toBe(M.dateInvalid);
    }
  });

  it('leaves no date when the current owner started today', () => {
    const range = transferDateRange('2026-12-14', '2026-12-14');
    expect(validateOwnershipTransferDate('2026-12-14', range)).toBe(
      M.dateTooEarly,
    );
  });
});

describe('validateOwnershipTransferOwner', () => {
  const currentUser = aVehicleOwnership({
    ownerType: 'USER',
    ownerUserId: USER_ID,
    ownerOrganizationId: null,
  });

  it('requires the id of the chosen type', () => {
    expect(validateOwnershipTransferOwner('USER', ' ', null)).toBe(
      M.ownerRequired.USER,
    );
    expect(validateOwnershipTransferOwner('ORGANIZATION', '', null)).toBe(
      M.ownerRequired.ORGANIZATION,
    );
  });

  it('requires a GUID, not the empty one', () => {
    for (const value of [
      'abc',
      '0193a8c0000070008000000000000a9',
      `{${USER_ID}}`,
      '00000000-0000-0000-0000-000000000000',
    ]) {
      expect(validateOwnershipTransferOwner('USER', value, null)).toBe(
        M.ownerInvalid,
      );
    }
    expect(validateOwnershipTransferOwner('USER', ` ${USER_ID} `, null)).toBe(
      null,
    );
  });

  it('refuses the current owner when it is known (same type and id, any case)', () => {
    expect(
      validateOwnershipTransferOwner(
        'USER',
        USER_ID.toUpperCase(),
        currentUser,
      ),
    ).toBe(M.ownerSame);
    // The same id as an organization is another party: the API decides.
    expect(
      validateOwnershipTransferOwner('ORGANIZATION', USER_ID, currentUser),
    ).toBeNull();
    expect(
      validateOwnershipTransferOwner('USER', ORG_ID, currentUser),
    ).toBeNull();
  });
});

describe('toTransferOwnershipRequest', () => {
  it('sends a user’s id only, the organization id null, no document', () => {
    const request = toTransferOwnershipRequest(
      'USER',
      ` ${USER_ID} `,
      '2026-12-10',
    );
    expect(request).toEqual({
      newOwnerType: 'USER',
      newOwnerUserId: USER_ID,
      newOwnerOrganizationId: null,
      transferDate: '2026-12-10',
      supportingDocumentId: null,
    });
  });

  it('sends an organization’s id only, the user id null', () => {
    const request = toTransferOwnershipRequest(
      'ORGANIZATION',
      ORG_ID,
      '2026-12-10',
    );
    expect(request).toEqual({
      newOwnerType: 'ORGANIZATION',
      newOwnerUserId: null,
      newOwnerOrganizationId: ORG_ID,
      transferDate: '2026-12-10',
      supportingDocumentId: null,
    });
  });

  it('serializes the date as the DateOnly string, never a timestamp', () => {
    expect(
      JSON.stringify(toTransferOwnershipRequest('USER', USER_ID, '2026-12-10')),
    ).toBe(
      `{"newOwnerType":"USER","newOwnerUserId":"${USER_ID}","newOwnerOrganizationId":null,"transferDate":"2026-12-10","supportingDocumentId":null}`,
    );
  });
});

describe('ownershipTransferOutcomeUnknown', () => {
  const transferUrl =
    'http://localhost/api/vehicles/0193a8c0-0000-7000-8000-0000000000f1/ownerships/transfers';
  const failureOf = (cause: unknown) =>
    ownershipTransferOutcomeUnknown(describeApiError(cause));

  it('is unknown after a 5xx or network failure of the transfer itself', () => {
    for (const status of [0, 500, 503]) {
      expect(
        failureOf(new HttpErrorResponse({ status, url: transferUrl })),
      ).toBe(true);
    }
  });

  it('is known (never sent) when the session could not be renewed, or another request failed', () => {
    expect(failureOf(new SessionUnavailableError())).toBe(false);
    expect(
      failureOf(
        new HttpErrorResponse({
          status: 503,
          url: 'http://localhost/api/auth/refresh-token',
        }),
      ),
    ).toBe(false);
  });

  it.each([400, 403, 404, 409, 422, 429])(
    'is known after a %s answer',
    (status) => {
      expect(
        failureOf(new HttpErrorResponse({ status, url: transferUrl })),
      ).toBe(false);
    },
  );

  it('keeps the claim’s own check to the claim URL', () => {
    expect(
      ownershipClaimOutcomeUnknown(
        describeApiError(
          new HttpErrorResponse({ status: 503, url: transferUrl }),
        ),
      ),
    ).toBe(false);
  });
});
