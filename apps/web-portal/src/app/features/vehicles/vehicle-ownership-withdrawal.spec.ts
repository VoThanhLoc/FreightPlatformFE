import { HttpErrorResponse } from '@angular/common/http';
import {
  describeApiError,
  SessionUnavailableError,
} from '@freight-platform/api';
import { Vehicle, VehiclePermissions } from '@freight-platform/models';
import { aVehicle, aVehicleOwnership } from '@freight-platform/models/testing';
import { ownershipClaimOutcomeUnknown } from './vehicle-ownership-claim';
import {
  ownershipWithdrawOutcomeUnknown,
  ownershipWithdrawSummary,
  vehicleOwnershipWithdrawAllowed,
} from './vehicle-ownership-withdrawal';

const ALL = Object.values(VehiclePermissions);
const withdrawable = (overrides: Partial<Vehicle> = {}) =>
  aVehicle({
    status: 'ACTIVE',
    ownershipStatus: 'PENDING_VERIFICATION',
    permissions: ALL,
    ...overrides,
  });

describe('vehicleOwnershipWithdrawAllowed', () => {
  it('allows it with VEHICLES.OWNERSHIP.MANAGE on an ACTIVE or INACTIVE vehicle', () => {
    expect(vehicleOwnershipWithdrawAllowed(withdrawable())).toBe(true);
    expect(
      vehicleOwnershipWithdrawAllowed(withdrawable({ status: 'INACTIVE' })),
    ).toBe(true);
    expect(
      vehicleOwnershipWithdrawAllowed(
        withdrawable({ permissions: [VehiclePermissions.OwnershipManage] }),
      ),
    ).toBe(true);
  });

  it('allows it whatever the ownership status (a pending transfer reads VERIFIED)', () => {
    for (const ownershipStatus of [
      'VERIFIED',
      'PENDING_VERIFICATION',
      'NOT_VERIFIED',
    ] as const) {
      expect(
        vehicleOwnershipWithdrawAllowed(withdrawable({ ownershipStatus })),
      ).toBe(true);
    }
  });

  it('needs exactly VEHICLES.OWNERSHIP.MANAGE, whatever the relation', () => {
    const without = ALL.filter((p) => p !== VehiclePermissions.OwnershipManage);
    for (const relation of ['MANAGER', 'OPERATOR'] as const) {
      expect(
        vehicleOwnershipWithdrawAllowed(
          withdrawable({ permissions: without, relation }),
        ),
      ).toBe(false);
    }
  });

  it('allows nothing for missing or malformed permissions', () => {
    for (const permissions of [undefined, null, 'VEHICLES.OWNERSHIP.MANAGE']) {
      expect(
        vehicleOwnershipWithdrawAllowed(
          withdrawable({ permissions: permissions as unknown as string[] }),
        ),
      ).toBe(false);
    }
    expect(vehicleOwnershipWithdrawAllowed(null)).toBe(false);
  });

  it('allows nothing for a decommissioned vehicle or an unknown status', () => {
    expect(
      vehicleOwnershipWithdrawAllowed(
        withdrawable({ status: 'DECOMMISSIONED' }),
      ),
    ).toBe(false);
    expect(
      vehicleOwnershipWithdrawAllowed(
        withdrawable({ status: 'SCRAPPED' as Vehicle['status'] }),
      ),
    ).toBe(false);
  });
});

describe('ownershipWithdrawOutcomeUnknown', () => {
  const withdrawUrl =
    'http://localhost/api/vehicles/0193a8c0-0000-7000-8000-0000000000f1/ownerships/0193a8c0-0000-7000-8000-0000000000b5/withdraw';
  const failureOf = (cause: unknown) =>
    ownershipWithdrawOutcomeUnknown(describeApiError(cause));

  it('is unknown after a 5xx or network failure of the withdrawal itself', () => {
    for (const status of [0, 500, 503]) {
      expect(
        failureOf(new HttpErrorResponse({ status, url: withdrawUrl })),
      ).toBe(true);
    }
  });

  it('is known (never sent) when the session could not be renewed first', () => {
    expect(failureOf(new SessionUnavailableError())).toBe(false);
  });

  it('is known (never sent) after a 5xx of another request (the refresh)', () => {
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
        failureOf(new HttpErrorResponse({ status, url: withdrawUrl })),
      ).toBe(false);
    },
  );

  it('keeps the claim’s own check to the claim URL', () => {
    const failure = describeApiError(
      new HttpErrorResponse({ status: 503, url: withdrawUrl }),
    );
    expect(ownershipClaimOutcomeUnknown(failure)).toBe(false);
  });
});

describe('ownershipWithdrawSummary', () => {
  it('names the record by type, start date and id, without owner names', () => {
    const id = '0193a8c0-0000-7000-8000-0000000000b7';
    expect(
      ownershipWithdrawSummary(
        aVehicleOwnership({
          id,
          claimType: 'TRANSFER',
          ownershipStartDate: '2026-05-01',
        }),
      ),
    ).toBe(
      `Yêu cầu chuyển nhượng từ ngày 1 thg 5, 2026 (mã ${id}) sẽ chuyển sang trạng thái Đã hủy và vẫn được giữ trong lịch sử sở hữu.`,
    );
  });
});
