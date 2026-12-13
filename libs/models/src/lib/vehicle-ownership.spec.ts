import * as models from '../index';
import { aVehicleOwnership } from '../testing';
import type {
  ClaimVehicleOwnershipRequest,
  TransferVehicleOwnershipRequest,
  VehicleOwnership,
  VehicleOwnershipHistoryQuery,
} from '../index';

describe('vehicle ownership models', () => {
  it('are exported from the library index', () => {
    expect(models.VehicleOwnershipErrorCodes).toBeDefined();
    expect(models.VehiclePermissions.OwnershipManage).toBe(
      'VEHICLES.OWNERSHIP.MANAGE',
    );
    // Type-only exports: these compile only if the index exports them.
    const query: VehicleOwnershipHistoryQuery = { page: 1, pageSize: 20 };
    const claim: ClaimVehicleOwnershipRequest = {
      ownershipStartDate: '2026-12-01',
    };
    const transfer: TransferVehicleOwnershipRequest = {
      newOwnerType: 'ORGANIZATION',
      newOwnerOrganizationId: '0193a8c0-0000-7000-8000-0000000000c1',
      transferDate: '2026-12-10',
    };
    expect([query, claim, transfer]).toHaveLength(3);
  });

  it('name exactly the error codes of FreightPlatformBE', () => {
    expect(Object.values(models.VehicleOwnershipErrorCodes).sort()).toEqual(
      [
        'Document.NotUsable',
        'Ownership.AlreadyVerified',
        'Ownership.ClaimPending',
        'Ownership.NoVerifiedOwner',
        'Ownership.NotFound',
        'Ownership.NotPending',
        'Ownership.NotVerified',
        'Ownership.PeriodsOverlap',
        'Ownership.StartInFuture',
        'Ownership.TransferToSameOwner',
        'Paging.Invalid',
        'Party.NotFound',
        'Party.TypeInvalid',
      ].sort(),
    );
  });

  it('give the ownership fixture exactly the OwnershipDto properties', () => {
    const dto: VehicleOwnership = aVehicleOwnership();
    expect(Object.keys(dto)).toEqual([
      'id',
      'vehicleId',
      'ownerType',
      'ownerUserId',
      'ownerOrganizationId',
      'claimType',
      'ownershipStartDate',
      'ownershipEndDate',
      'status',
      'supportingDocumentId',
      'requestedByUserId',
      'verifiedAt',
      'verifiedByUserId',
      'rejectionReason',
      'createdAt',
      'updatedAt',
    ]);
    // No owner name or contact: the API returns ids only.
    expect(Object.keys(dto).some((key) => /name|email|phone/i.test(key))).toBe(
      false,
    );
  });
});
