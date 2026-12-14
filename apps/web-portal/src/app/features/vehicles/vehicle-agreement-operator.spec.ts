import { VehicleAgreementTypes } from '@freight-platform/models';
import {
  agreementNeedsOperator,
  isOwnerParty,
  OrganizationOperator,
  ownerPartyOf,
  toCreateVehicleAgreementRequest,
  UserOperator,
  vehicleOperatorError,
  VehiclePartyRef,
} from './vehicle-agreement-operator';

const OWNER_USER = '0193a8c0-0000-7000-8000-00000000000a';
const OTHER_USER = '0193a8c0-0000-7000-8000-00000000000b';
const ORG = '0193a8c0-0000-7000-8000-0000000000c1';

const userOwner: VehiclePartyRef = { type: 'USER', id: OWNER_USER };
const orgOwner: VehiclePartyRef = { type: 'ORGANIZATION', id: ORG };
const anotherUser: UserOperator = {
  type: 'USER',
  userId: OTHER_USER,
  fullName: 'Trần Thị Bình',
};
const ownerAsUser: UserOperator = {
  type: 'USER',
  userId: OWNER_USER.toUpperCase(),
  fullName: 'Nguyễn Văn An',
};
const org: OrganizationOperator = {
  type: 'ORGANIZATION',
  organizationId: ORG,
  organizationCode: 'ABC-TRANS',
  organizationName: 'Vận tải ABC',
  organizationType: 'TRANSPORT_COMPANY',
};
const terms = { startDate: '2026-12-01' };
const operatorTypes = VehicleAgreementTypes.filter(
  (t) => t !== 'OWNER_OPERATED',
);

describe('vehicle agreement operator', () => {
  describe('ownerPartyOf', () => {
    it('reads the id of the owner type only', () => {
      expect(
        ownerPartyOf({
          ownerType: 'USER',
          ownerUserId: OWNER_USER,
          ownerOrganizationId: null,
        }),
      ).toEqual(userOwner);
      expect(
        ownerPartyOf({
          ownerType: 'ORGANIZATION',
          ownerUserId: OWNER_USER,
          ownerOrganizationId: ORG,
        }),
      ).toEqual(orgOwner);
    });

    it('has no owner without an ownership or its id', () => {
      expect(ownerPartyOf(null)).toBeNull();
      expect(
        ownerPartyOf({
          ownerType: 'ORGANIZATION',
          ownerUserId: OWNER_USER,
          ownerOrganizationId: null,
        }),
      ).toBeNull();
    });
  });

  it('compares the type and the id, ignoring the case of the id', () => {
    expect(
      isOwnerParty(userOwner, { type: 'USER', id: OWNER_USER.toUpperCase() }),
    ).toBe(true);
    // Same GUID, other type: not the owner.
    expect(
      isOwnerParty(userOwner, { type: 'ORGANIZATION', id: OWNER_USER }),
    ).toBe(false);
    expect(isOwnerParty(null, userOwner)).toBe(false);
  });

  it('needs an operator for every type but OWNER_OPERATED', () => {
    expect(agreementNeedsOperator('OWNER_OPERATED')).toBe(false);
    expect(operatorTypes).toEqual(['LEASE', 'AFFILIATION', 'SERVICE_CONTRACT']);
    for (const type of operatorTypes) {
      expect(agreementNeedsOperator(type)).toBe(true);
    }
  });

  describe('vehicleOperatorError', () => {
    it.each(operatorTypes)(
      '%s: requires an operator other than the owner',
      (type) => {
        expect(vehicleOperatorError(type, null, userOwner)).toBe('required');
        expect(vehicleOperatorError(type, ownerAsUser, userOwner)).toBe(
          'owner',
        );
        expect(vehicleOperatorError(type, org, orgOwner)).toBe('owner');
        expect(vehicleOperatorError(type, anotherUser, userOwner)).toBeNull();
        expect(vehicleOperatorError(type, org, userOwner)).toBeNull();
      },
    );

    it('OWNER_OPERATED: never objects, whatever is selected', () => {
      expect(
        vehicleOperatorError('OWNER_OPERATED', null, userOwner),
      ).toBeNull();
      expect(
        vehicleOperatorError('OWNER_OPERATED', ownerAsUser, userOwner),
      ).toBeNull();
      expect(
        vehicleOperatorError('OWNER_OPERATED', anotherUser, userOwner),
      ).toBeNull();
    });

    it('lets the API decide when the owner is not known', () => {
      expect(vehicleOperatorError('LEASE', ownerAsUser, null)).toBeNull();
    });
  });

  describe('toCreateVehicleAgreementRequest', () => {
    it('OWNER_OPERATED carries no operator keys, even with a selection', () => {
      const request = toCreateVehicleAgreementRequest(
        'OWNER_OPERATED',
        terms,
        anotherUser,
        userOwner,
      );
      expect(request).toEqual({
        startDate: '2026-12-01',
        agreementType: 'OWNER_OPERATED',
      });
      expect(Object.keys(request ?? {})).not.toContain('operatorType');
      expect(Object.keys(request ?? {})).not.toContain('operatorUserId');
      expect(Object.keys(request ?? {})).not.toContain(
        'operatorOrganizationId',
      );
    });

    it.each(operatorTypes)(
      '%s with a user: operatorType USER and only the user id',
      (type) => {
        expect(
          toCreateVehicleAgreementRequest(
            type,
            { ...terms, endDate: '2027-11-30', agreementDocumentId: 'doc-1' },
            anotherUser,
            userOwner,
          ),
        ).toEqual({
          startDate: '2026-12-01',
          endDate: '2027-11-30',
          agreementDocumentId: 'doc-1',
          agreementType: type,
          operatorType: 'USER',
          operatorUserId: OTHER_USER,
        });
      },
    );

    it.each(operatorTypes)(
      '%s with an organization: only the organization id',
      (type) => {
        expect(
          toCreateVehicleAgreementRequest(type, terms, org, userOwner),
        ).toEqual({
          startDate: '2026-12-01',
          agreementType: type,
          operatorType: 'ORGANIZATION',
          operatorOrganizationId: ORG,
        });
      },
    );

    it('sends neither a name nor a code of the operator', () => {
      const request = toCreateVehicleAgreementRequest(
        'LEASE',
        terms,
        org,
        userOwner,
      );
      expect(JSON.stringify(request)).not.toContain('ABC');
    });

    it('leaves out an empty end date and document', () => {
      expect(
        toCreateVehicleAgreementRequest(
          'LEASE',
          { ...terms, endDate: null, agreementDocumentId: '' },
          anotherUser,
          userOwner,
        ),
      ).not.toHaveProperty('endDate');
    });

    it('has no request without an operator, or with the owner as operator', () => {
      expect(
        toCreateVehicleAgreementRequest('LEASE', terms, null, userOwner),
      ).toBeNull();
      expect(
        toCreateVehicleAgreementRequest(
          'AFFILIATION',
          terms,
          ownerAsUser,
          userOwner,
        ),
      ).toBeNull();
      expect(
        toCreateVehicleAgreementRequest(
          'SERVICE_CONTRACT',
          terms,
          org,
          orgOwner,
        ),
      ).toBeNull();
    });
  });
});
