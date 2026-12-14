import { HttpErrorResponse } from '@angular/common/http';
import {
  describeApiError,
  SessionUnavailableError,
} from '@freight-platform/api';
import { Vehicle, VehiclePermissions } from '@freight-platform/models';
import { aVehicle } from '@freight-platform/models/testing';
import {
  ownershipClaimOutcomeUnknown,
  toClaimOwnershipRequest,
  validateOwnershipClaimDate,
  vehicleOwnershipClaimAllowed,
} from './vehicle-ownership-claim';

const ALL = Object.values(VehiclePermissions);
const claimable = (overrides: Partial<Vehicle> = {}) =>
  aVehicle({
    status: 'ACTIVE',
    ownershipStatus: 'NOT_VERIFIED',
    permissions: ALL,
    ...overrides,
  });

describe('vehicleOwnershipClaimAllowed', () => {
  it('allows it with VEHICLES.OWNERSHIP.MANAGE, no owner or pending claim, ACTIVE or INACTIVE', () => {
    expect(vehicleOwnershipClaimAllowed(claimable())).toBe(true);
    expect(
      vehicleOwnershipClaimAllowed(claimable({ status: 'INACTIVE' })),
    ).toBe(true);
    expect(
      vehicleOwnershipClaimAllowed(
        claimable({ permissions: [VehiclePermissions.OwnershipManage] }),
      ),
    ).toBe(true);
  });

  it('needs exactly VEHICLES.OWNERSHIP.MANAGE, whatever the relation', () => {
    const without = ALL.filter((p) => p !== VehiclePermissions.OwnershipManage);
    expect(
      vehicleOwnershipClaimAllowed(
        claimable({ permissions: without, relation: 'MANAGER' }),
      ),
    ).toBe(false);
    expect(vehicleOwnershipClaimAllowed(claimable({ permissions: [] }))).toBe(
      false,
    );
  });

  it('allows nothing for missing or malformed permissions', () => {
    for (const permissions of [undefined, null, 'VEHICLES.OWNERSHIP.MANAGE']) {
      expect(
        vehicleOwnershipClaimAllowed(
          claimable({ permissions: permissions as unknown as string[] }),
        ),
      ).toBe(false);
    }
    expect(vehicleOwnershipClaimAllowed(null)).toBe(false);
  });

  it('allows nothing with a verified owner or a pending claim', () => {
    expect(
      vehicleOwnershipClaimAllowed(claimable({ ownershipStatus: 'VERIFIED' })),
    ).toBe(false);
    expect(
      vehicleOwnershipClaimAllowed(
        claimable({ ownershipStatus: 'PENDING_VERIFICATION' }),
      ),
    ).toBe(false);
  });

  it('allows nothing for a decommissioned vehicle or an unknown status', () => {
    expect(
      vehicleOwnershipClaimAllowed(claimable({ status: 'DECOMMISSIONED' })),
    ).toBe(false);
    expect(
      vehicleOwnershipClaimAllowed(
        claimable({ status: 'SCRAPPED' as Vehicle['status'] }),
      ),
    ).toBe(false);
  });
});

describe('validateOwnershipClaimDate', () => {
  const today = '2026-12-14';

  it('requires a date', () => {
    expect(validateOwnershipClaimDate('', today)).toBe(
      'Vui lòng chọn ngày bắt đầu sở hữu.',
    );
  });

  it.each(['2026-02-30', '14/12/2026', '2026-1-1', 'abc'])(
    'refuses %s, not a real yyyy-MM-dd date',
    (value) => {
      expect(validateOwnershipClaimDate(value, today)).toBe(
        'Ngày không hợp lệ.',
      );
    },
  );

  it('refuses a date after today (UTC)', () => {
    expect(validateOwnershipClaimDate('2026-12-15', today)).toBe(
      'Ngày bắt đầu sở hữu không được ở tương lai (theo giờ UTC).',
    );
  });

  it.each([today, '2026-12-13', '1970-01-01'])(
    'accepts %s (no lower bound)',
    (value) => {
      expect(validateOwnershipClaimDate(value, today)).toBeNull();
    },
  );
});

describe('toClaimOwnershipRequest', () => {
  it('sends the date and no document', () => {
    expect(toClaimOwnershipRequest('2026-01-15')).toEqual({
      ownershipStartDate: '2026-01-15',
      supportingDocumentId: null,
    });
  });
});

describe('ownershipClaimOutcomeUnknown', () => {
  const claimUrl =
    'http://localhost/api/vehicles/0193a8c0-0000-7000-8000-0000000000f1/ownerships';
  const failureOf = (cause: unknown) =>
    ownershipClaimOutcomeUnknown(describeApiError(cause));

  it('is unknown after a 5xx or network failure of the claim itself', () => {
    expect(
      failureOf(new HttpErrorResponse({ status: 503, url: claimUrl })),
    ).toBe(true);
    expect(failureOf(new HttpErrorResponse({ status: 0, url: claimUrl }))).toBe(
      true,
    );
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
      expect(failureOf(new HttpErrorResponse({ status, url: claimUrl }))).toBe(
        false,
      );
    },
  );
});
