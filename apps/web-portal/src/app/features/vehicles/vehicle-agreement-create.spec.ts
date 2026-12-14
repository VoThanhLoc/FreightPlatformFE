import { HttpErrorResponse } from '@angular/common/http';
import {
  describeApiError,
  SessionUnavailableError,
} from '@freight-platform/api';
import {
  CreateVehicleAgreementRequest,
  VehiclePermissions,
} from '@freight-platform/models';
import { aVehicle, aVehicleAgreement } from '@freight-platform/models/testing';
import {
  AGREEMENT_CREATE_MESSAGES as M,
  agreementCreateOutcomeUnknown,
  agreementSubmitOutcomeUnknown,
  matchesCreatedAgreement,
  RECONCILE_CLOCK_SKEW_MS,
  validateVehicleAgreementForm,
  VEHICLE_AGREEMENT_CREATE_ERROR_FIELDS,
  VEHICLE_AGREEMENT_CREATE_ERROR_MESSAGES,
  VEHICLE_AGREEMENT_SUBMIT_ERROR_MESSAGES,
  vehicleAgreementCreateAllowed,
  vehicleAgreementSubmitAllowed,
} from './vehicle-agreement-create';

const MANAGE = [
  VehiclePermissions.AgreementRead,
  VehiclePermissions.AgreementManage,
];
const READ = [VehiclePermissions.VehicleRead, VehiclePermissions.AgreementRead];
const OWNER = '0193a8c0-0000-7000-8000-0000000000a1';
const OPERATOR = '0193a8c0-0000-7000-8000-0000000000a9';
const ORG = '0193a8c0-0000-7000-8000-0000000000c1';

describe('vehicle agreement create rules', () => {
  describe('vehicleAgreementCreateAllowed', () => {
    it('needs AGREEMENT.MANAGE, a verified ownership and a vehicle in use', () => {
      const ok = aVehicle({
        permissions: MANAGE,
        ownershipStatus: 'VERIFIED',
        status: 'ACTIVE',
      });
      expect(vehicleAgreementCreateAllowed(ok)).toBe(true);
      expect(vehicleAgreementCreateAllowed({ ...ok, status: 'INACTIVE' })).toBe(
        true,
      );
      expect(
        vehicleAgreementCreateAllowed({ ...ok, status: 'DECOMMISSIONED' }),
      ).toBe(false);
      expect(
        vehicleAgreementCreateAllowed({
          ...ok,
          ownershipStatus: 'PENDING_VERIFICATION',
        }),
      ).toBe(false);
      expect(vehicleAgreementCreateAllowed({ ...ok, permissions: READ })).toBe(
        false,
      );
      expect(vehicleAgreementCreateAllowed(null)).toBe(false);
    });

    it('never from the relation: a MANAGER without the permission gets nothing', () => {
      const manager = aVehicle({
        relation: 'MANAGER',
        permissions: READ,
        ownershipStatus: 'VERIFIED',
      });
      expect(vehicleAgreementCreateAllowed(manager)).toBe(false);
      const operator = aVehicle({
        relation: 'OPERATOR',
        permissions: MANAGE,
        ownershipStatus: 'VERIFIED',
      });
      expect(vehicleAgreementCreateAllowed(operator)).toBe(true);
    });
  });

  describe('vehicleAgreementSubmitAllowed', () => {
    const vehicle = aVehicle({ permissions: MANAGE });
    it('offers submitting a draft only', () => {
      expect(
        vehicleAgreementSubmitAllowed(
          vehicle,
          aVehicleAgreement({ status: 'DRAFT' }),
        ),
      ).toBe(true);
      for (const status of [
        'PENDING_VERIFICATION',
        'ACTIVE',
        'EXPIRED',
        'TERMINATED',
        'REJECTED',
      ] as const) {
        expect(
          vehicleAgreementSubmitAllowed(vehicle, aVehicleAgreement({ status })),
        ).toBe(false);
      }
    });

    it('needs AGREEMENT.MANAGE and a vehicle that is not decommissioned', () => {
      const draft = aVehicleAgreement({ status: 'DRAFT' });
      expect(
        vehicleAgreementSubmitAllowed({ ...vehicle, permissions: READ }, draft),
      ).toBe(false);
      expect(
        vehicleAgreementSubmitAllowed(
          { ...vehicle, status: 'DECOMMISSIONED' },
          draft,
        ),
      ).toBe(false);
      expect(vehicleAgreementSubmitAllowed(null, draft)).toBe(false);
      expect(vehicleAgreementSubmitAllowed(vehicle, null)).toBe(false);
    });

    it('does not take canTerminate as a permission to submit', () => {
      const draft = aVehicleAgreement({ status: 'DRAFT', canTerminate: true });
      expect(
        vehicleAgreementSubmitAllowed({ ...vehicle, permissions: READ }, draft),
      ).toBe(false);
    });
  });

  describe('validateVehicleAgreementForm', () => {
    const valid = {
      agreementType: 'LEASE',
      startDate: '2026-03-01',
      endDate: '',
    } as const;
    const none = { agreementType: null, startDate: null, endDate: null };

    it('accepts a type and a start date; the end date is optional', () => {
      expect(validateVehicleAgreementForm(valid, '2026-01-01')).toEqual(none);
      expect(
        validateVehicleAgreementForm(
          { ...valid, endDate: '2026-03-01' },
          '2026-01-01',
        ),
      ).toEqual(none);
    });

    it('requires a type and a start date', () => {
      expect(
        validateVehicleAgreementForm(
          { agreementType: null, startDate: ' ', endDate: '' },
          null,
        ),
      ).toEqual({
        agreementType: M.typeRequired,
        startDate: M.startRequired,
        endDate: null,
      });
    });

    it('refuses dates that are not real calendar days', () => {
      expect(
        validateVehicleAgreementForm(
          { ...valid, startDate: '2026-02-30' },
          null,
        ).startDate,
      ).toBe(M.dateInvalid);
      expect(
        validateVehicleAgreementForm({ ...valid, endDate: '2026-13-01' }, null)
          .endDate,
      ).toBe(M.dateInvalid);
    });

    it('refuses an end date before the start date (calendar days, no time zone)', () => {
      expect(
        validateVehicleAgreementForm({ ...valid, endDate: '2026-02-28' }, null)
          .endDate,
      ).toBe(M.endBeforeStart);
    });

    it('refuses a start before the owner’s ownership started, and accepts that very day', () => {
      expect(
        validateVehicleAgreementForm(
          { ...valid, startDate: '2025-12-31' },
          '2026-01-01',
        ).startDate,
      ).toBe(M.startBeforeOwnership);
      expect(
        validateVehicleAgreementForm(
          { ...valid, startDate: '2026-01-01' },
          '2026-01-01',
        ).startDate,
      ).toBeNull();
    });
  });

  describe('error contract', () => {
    it('has a message for every create refusal the API defines, and no Party.NotActive', () => {
      for (const code of [
        'Agreement.TypeInvalid',
        'Agreement.OwnershipNotVerified',
        'Agreement.OperatorInvalid',
        'Agreement.DatesInvalid',
        'Agreement.StartsBeforeOwnership',
        'Party.TypeInvalid',
        'Party.NotFound',
        'Document.NotUsable',
        'Vehicle.NotFound',
        'Vehicle.Forbidden',
        'Vehicle.PartyNotActive',
        'Vehicle.Decommissioned',
        'Vehicle.ConcurrentModification',
      ]) {
        expect(
          VEHICLE_AGREEMENT_CREATE_ERROR_MESSAGES[code],
          code,
        ).toBeTruthy();
      }
      expect(
        VEHICLE_AGREEMENT_CREATE_ERROR_MESSAGES['Party.NotActive'],
      ).toBeUndefined();
    });

    it('puts field refusals on their field', () => {
      expect(VEHICLE_AGREEMENT_CREATE_ERROR_FIELDS).toEqual({
        'Agreement.TypeInvalid': 'agreementType',
        'Party.TypeInvalid': 'operator',
        'Party.NotFound': 'operator',
        'Agreement.OperatorInvalid': 'operator',
        'Agreement.DatesInvalid': 'endDate',
        'Agreement.StartsBeforeOwnership': 'startDate',
      });
    });

    it('explains OwnerChanged and Conflict on submit', () => {
      expect(
        VEHICLE_AGREEMENT_SUBMIT_ERROR_MESSAGES['Agreement.OwnerChanged'],
      ).toContain('chủ sở hữu trước');
      expect(
        VEHICLE_AGREEMENT_SUBMIT_ERROR_MESSAGES['Agreement.OwnerChanged'],
      ).toContain('tạo hợp đồng mới');
      expect(
        VEHICLE_AGREEMENT_SUBMIT_ERROR_MESSAGES['Agreement.Conflict'],
      ).toContain('trùng');
      for (const code of [
        'Agreement.NotDraft',
        'Agreement.AlreadyEnded',
        'Vehicle.Decommissioned',
        'Vehicle.ConcurrentModification',
      ]) {
        expect(
          VEHICLE_AGREEMENT_SUBMIT_ERROR_MESSAGES[code],
          code,
        ).toBeTruthy();
      }
    });
  });

  describe('unknown outcomes', () => {
    const failed = (url: string, status: number) =>
      describeApiError(new HttpErrorResponse({ url, status, statusText: 'x' }));

    it('a network failure or 5xx of the request itself is unknown', () => {
      const create =
        'https://api.example.test/api/vehicles/v1/operating-agreements';
      expect(agreementCreateOutcomeUnknown(failed(create, 0))).toBe(true);
      expect(agreementCreateOutcomeUnknown(failed(create, 503))).toBe(true);
      expect(agreementCreateOutcomeUnknown(failed(create, 422))).toBe(false);
      expect(
        agreementSubmitOutcomeUnknown(failed(`${create}/a1/submit`, 504)),
      ).toBe(true);
      // A failure of another request (e.g. the token refresh) changed nothing.
      expect(
        agreementCreateOutcomeUnknown(
          failed('https://api.example.test/api/auth/refresh-token', 503),
        ),
      ).toBe(false);
      expect(agreementSubmitOutcomeUnknown(failed(create, 503))).toBe(false);
    });

    it('a session that could not be renewed never sent the request', () => {
      expect(
        agreementCreateOutcomeUnknown(
          describeApiError(new SessionUnavailableError()),
        ),
      ).toBe(false);
    });
  });

  describe('matchesCreatedAgreement', () => {
    const sentAt = Date.parse('2026-05-10T08:00:00Z');
    const lease: CreateVehicleAgreementRequest = {
      agreementType: 'LEASE',
      operatorType: 'USER',
      operatorUserId: OPERATOR,
      startDate: '2026-06-01',
      endDate: '2026-12-31',
    };
    const owner = { type: 'USER' as const, id: OWNER };
    const draft = aVehicleAgreement({
      status: 'DRAFT',
      agreementType: 'LEASE',
      operatorType: 'USER',
      operatorUserId: OPERATOR.toUpperCase(),
      operatorOrganizationId: null,
      startDate: '2026-06-01',
      endDate: '2026-12-31',
      agreementDocumentId: null,
      createdAt: '2026-05-10T08:00:01+00:00',
    });

    it('matches the same draft created around the request', () => {
      expect(matchesCreatedAgreement(draft, lease, owner, sentAt)).toBe(true);
      // The server's clock may be behind the browser's.
      const early = new Date(
        sentAt - RECONCILE_CLOCK_SKEW_MS + 1000,
      ).toISOString();
      expect(
        matchesCreatedAgreement(
          { ...draft, createdAt: early },
          lease,
          owner,
          sentAt,
        ),
      ).toBe(true);
    });

    it.each([
      ['an older draft', { createdAt: '2026-05-10T07:00:00+00:00' }],
      ['another status', { status: 'PENDING_VERIFICATION' as const }],
      ['another type', { agreementType: 'AFFILIATION' as const }],
      ['another operator', { operatorUserId: OWNER }],
      [
        'an organization operator',
        {
          operatorType: 'ORGANIZATION' as const,
          operatorOrganizationId: OPERATOR,
        },
      ],
      ['another start', { startDate: '2026-06-02' }],
      ['no end', { endDate: null }],
      ['a document', { agreementDocumentId: ORG }],
    ])('does not match %s', (_, change) => {
      expect(
        matchesCreatedAgreement({ ...draft, ...change }, lease, owner, sentAt),
      ).toBe(false);
    });

    it('matches OWNER_OPERATED by the owner as operator', () => {
      const own: CreateVehicleAgreementRequest = {
        agreementType: 'OWNER_OPERATED',
        startDate: '2026-06-01',
      };
      const ownDraft = {
        ...draft,
        agreementType: 'OWNER_OPERATED' as const,
        operatorUserId: OWNER,
        endDate: null,
      };
      expect(matchesCreatedAgreement(ownDraft, own, owner, sentAt)).toBe(true);
      expect(
        matchesCreatedAgreement(
          ownDraft,
          own,
          { type: 'ORGANIZATION', id: ORG },
          sentAt,
        ),
      ).toBe(false);
    });
  });
});
