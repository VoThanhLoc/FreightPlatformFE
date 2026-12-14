import * as models from '../index';
import { aVehicleAgreement } from '../testing';
import type {
  CreateVehicleAgreementRequest,
  MyVehicleAgreementListQuery,
  TerminateVehicleAgreementRequest,
  VehicleAgreement,
  VehicleAgreementListQuery,
  VehicleAgreementRole,
} from '../index';

const ORG = '0193a8c0-0000-7000-8000-0000000000c1';
const USER = '0193a8c0-0000-7000-8000-0000000000a9';

describe('vehicle operating agreement models', () => {
  it('are exported from the library index', () => {
    expect(models.VehicleAgreementErrorCodes).toBeDefined();
    expect(models.VEHICLE_AGREEMENT_REASON_MAX_LENGTH).toBe(500);
    expect(models.VehiclePermissions.AgreementRead).toBe(
      'VEHICLES.AGREEMENT.READ',
    );
    expect(models.VehiclePermissions.AgreementManage).toBe(
      'VEHICLES.AGREEMENT.MANAGE',
    );
    // Type-only exports: these compile only if the index exports them.
    const list: VehicleAgreementListQuery = {
      status: 'ACTIVE',
      page: 1,
      pageSize: 20,
    };
    const role: VehicleAgreementRole = 'OPERATOR';
    const mine: MyVehicleAgreementListQuery = { role, status: 'DRAFT' };
    const terminate: TerminateVehicleAgreementRequest = { reason: null };
    expect([list, mine, terminate]).toHaveLength(3);
  });

  it('name exactly the error codes of FreightPlatformBE', () => {
    expect(Object.values(models.VehicleAgreementErrorCodes).sort()).toEqual(
      [
        'Agreement.AlreadyEnded',
        'Agreement.Conflict',
        'Agreement.DatesInvalid',
        'Agreement.NotDraft',
        'Agreement.NotFound',
        'Agreement.NotPending',
        'Agreement.NotTerminable',
        'Agreement.OperatorInvalid',
        'Agreement.OwnerChanged',
        'Agreement.OwnershipNotVerified',
        'Agreement.ReasonInvalid',
        'Agreement.RoleInvalid',
        'Agreement.StartsBeforeOwnership',
        'Agreement.StatusInvalid',
        'Agreement.TypeInvalid',
        'Document.NotUsable',
        'Paging.Invalid',
        'Party.NotFound',
        'Party.TypeInvalid',
      ].sort(),
    );
  });

  it('reuse the ownership constants for the codes both answer', () => {
    const own = models.VehicleOwnershipErrorCodes;
    const agr = models.VehicleAgreementErrorCodes;
    expect(agr.PartyTypeInvalid).toBe(own.PartyTypeInvalid);
    expect(agr.PartyNotFound).toBe(own.PartyNotFound);
    expect(agr.DocumentNotUsable).toBe(own.DocumentNotUsable);
    expect(agr.PagingInvalid).toBe(own.PagingInvalid);
  });

  it('give the agreement fixture exactly the AgreementDto properties', () => {
    const dto: VehicleAgreement = aVehicleAgreement();
    expect(Object.keys(dto)).toEqual([
      'id',
      'vehicleId',
      'ownerType',
      'ownerUserId',
      'ownerOrganizationId',
      'operatorType',
      'operatorUserId',
      'operatorOrganizationId',
      'agreementType',
      'exclusiveRights',
      'startDate',
      'endDate',
      'status',
      'agreementDocumentId',
      'submittedAt',
      'verifiedAt',
      'verifiedByUserId',
      'rejectionReason',
      'terminatedAt',
      'terminationReason',
      'createdAt',
      'updatedAt',
      'vehicleCode',
      'licensePlate',
      // Serialized last: a non-positional property of the AgreementDto record.
      'canTerminate',
    ]);
    // No party names or permission lists: the API returns ids, and only
    // whether this caller may terminate.
    expect(
      Object.keys(dto).some((key) => /name|email|phone|permission/i.test(key)),
    ).toBe(false);
    // Never granted by default: only an answer that says so allows it.
    expect(dto.canTerminate).toBe(false);
    // The nullable fields are null by default; dates are DateOnly strings.
    expect(dto.endDate).toBeNull();
    expect(dto.vehicleCode).toBeNull();
    expect(dto.licensePlate).toBeNull();
    expect(dto.startDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('require canTerminate as a boolean (compile-time)', () => {
    const { canTerminate, ...rest } = aVehicleAgreement({ canTerminate: true });
    expect(canTerminate).toBe(true);
    // @ts-expect-error: every AgreementDto carries canTerminate.
    const missing: VehicleAgreement = rest;
    const wrong: VehicleAgreement = {
      ...rest,
      // @ts-expect-error: a boolean, never a string.
      canTerminate: 'true',
    };
    expect([missing, wrong]).toHaveLength(2);
  });

  it('list the agreement types and statuses of FreightPlatformBE, in lifecycle order', () => {
    expect(models.VehicleAgreementTypes).toEqual([
      'OWNER_OPERATED',
      'LEASE',
      'AFFILIATION',
      'SERVICE_CONTRACT',
    ]);
    expect(models.VehicleAgreementStatuses).toEqual([
      'DRAFT',
      'PENDING_VERIFICATION',
      'ACTIVE',
      'EXPIRED',
      'TERMINATED',
      'REJECTED',
    ]);
  });

  it('let an OWNER_OPERATED request carry no operator at all (compile-time)', () => {
    const ownerOperated: CreateVehicleAgreementRequest = {
      agreementType: 'OWNER_OPERATED',
      startDate: '2026-12-15',
    };
    const withType: CreateVehicleAgreementRequest = {
      agreementType: 'OWNER_OPERATED',
      // @ts-expect-error: OWNER_OPERATED never names an operator.
      operatorType: 'USER',
      operatorUserId: USER,
      startDate: '2026-12-15',
    };
    // @ts-expect-error: not even as null.
    const withNull: CreateVehicleAgreementRequest = {
      agreementType: 'OWNER_OPERATED',
      operatorUserId: null,
      startDate: '2026-12-15',
    };
    expect([ownerOperated, withType, withNull]).toHaveLength(3);
  });

  it('require exactly the id of the operator type for the other types (compile-time)', () => {
    const lease: CreateVehicleAgreementRequest = {
      agreementType: 'LEASE',
      operatorType: 'ORGANIZATION',
      operatorOrganizationId: ORG,
      startDate: '2026-12-15',
      endDate: '2027-12-14',
    };
    // @ts-expect-error: a USER operator names a user, not an organization.
    const wrongId: CreateVehicleAgreementRequest = {
      agreementType: 'AFFILIATION',
      operatorType: 'USER',
      operatorOrganizationId: ORG,
      startDate: '2026-12-15',
    };
    // @ts-expect-error: an ORGANIZATION operator cannot also name a user.
    const both: CreateVehicleAgreementRequest = {
      agreementType: 'SERVICE_CONTRACT',
      operatorType: 'ORGANIZATION',
      operatorOrganizationId: ORG,
      operatorUserId: USER,
      startDate: '2026-12-15',
    };
    // @ts-expect-error: a LEASE needs an operator.
    const none: CreateVehicleAgreementRequest = {
      agreementType: 'LEASE',
      startDate: '2026-12-15',
    };
    expect([lease, wrongId, both, none]).toHaveLength(4);
  });
});
