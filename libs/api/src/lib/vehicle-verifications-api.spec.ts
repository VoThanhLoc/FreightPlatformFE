import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import {
  VehicleAgreementErrorCodes,
  VehicleAgreementReview,
  VehicleVerificationErrorCodes,
} from '@freight-platform/models';
import { aPage, aVehicleAgreement } from '@freight-platform/models/testing';
import { firstValueFrom } from 'rxjs';
import { toApiError } from './api-error';
import { provideApi } from './provide-api';
import { VehicleVerificationsApi } from './vehicle-verifications-api';

const VEHICLE = '0193a8c0-0000-7000-8000-0000000000f1';
const AGREEMENT = '0193a8c0-0000-7000-8000-0000000000e1';
const base = 'https://api.example.test';
const root = `${base}/api/platform/vehicle-verifications`;
const one = `${root}/vehicles/${VEHICLE}/operating-agreements/${AGREEMENT}`;

describe('VehicleVerificationsApi', () => {
  let backend: HttpTestingController;
  let api: VehicleVerificationsApi;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideApi({ baseUrl: `${base}/` }),
        provideHttpClientTesting(),
      ],
    });
    backend = TestBed.inject(HttpTestingController);
    api = TestBed.inject(VehicleVerificationsApi);
  });

  // Also proves no method sends a request it was not asked to.
  afterEach(() => backend.verify());

  async function failWith(
    source: Promise<unknown>,
    url: string,
    status: number,
    errorCode?: string,
  ) {
    backend
      .expectOne(url)
      .flush(
        { status, errorCode, traceId: 't-rev' },
        { status, statusText: 'Error' },
      );
    const error = await source.catch((e: unknown) => e);
    // Never sent again.
    backend.expectNone(() => true);
    return toApiError(error);
  }

  it('requests nothing until a result is subscribed', () => {
    api.listPendingAgreements();
    api.getAgreement(VEHICLE, AGREEMENT);
    api.verifyAgreement(VEHICLE, AGREEMENT);
    api.rejectAgreement(VEHICLE, AGREEMENT, { reason: 'x' });
    backend.expectNone(() => true);
  });

  describe('listPendingAgreements', () => {
    it('gets the queue without paging by default', async () => {
      const entry: VehicleAgreementReview = {
        vehicleId: VEHICLE,
        vehicleCode: 'VH-00000000000A',
        licensePlate: '51C12345',
        item: aVehicleAgreement({
          id: AGREEMENT,
          status: 'PENDING_VERIFICATION',
        }),
        canReview: true,
      };
      const notMine: VehicleAgreementReview = {
        ...entry,
        item: aVehicleAgreement({ status: 'PENDING_VERIFICATION' }),
        canReview: false,
      };
      const result = firstValueFrom(api.listPendingAgreements());
      const request = backend.expectOne(`${root}/operating-agreements`);
      expect(request.request.method).toBe('GET');
      expect(request.request.params.keys()).toEqual([]);
      request.flush(aPage([entry, notMine]));
      // `canReview` is passed on as the API sent it, false included.
      expect((await result).items).toEqual([entry, notMine]);
      expect((await result).items.map((e) => e.canReview)).toEqual([
        true,
        false,
      ]);
    });

    it('sends the page and page size asked for', () => {
      api.listPendingAgreements({ page: 3, pageSize: 100 }).subscribe();
      const request = backend.expectOne(
        (r) => r.url === `${root}/operating-agreements`,
      );
      expect(request.request.params.get('page')).toBe('3');
      expect(request.request.params.get('pageSize')).toBe('100');
      request.flush(aPage([], 3, 100, 0));
    });

    it.each([
      [400, 'Paging.Invalid'],
      [403, undefined],
    ])('passes on %s %s', async (status, code) => {
      expect(
        await failWith(
          firstValueFrom(api.listPendingAgreements()),
          `${root}/operating-agreements`,
          status,
          code,
        ),
      ).toMatchObject({ status, errorCode: code ?? null });
    });
  });

  describe('getAgreement', () => {
    it.each([
      'PENDING_VERIFICATION',
      'ACTIVE',
      'REJECTED',
      'TERMINATED',
    ] as const)(
      'gets one agreement in the queue entry shape, %s too',
      async (status) => {
        const entry: VehicleAgreementReview = {
          vehicleId: VEHICLE,
          vehicleCode: 'VH-00000000000A',
          licensePlate: '51C12345',
          item: aVehicleAgreement({ id: AGREEMENT, status }),
          canReview: status === 'PENDING_VERIFICATION',
        };
        const result = firstValueFrom(api.getAgreement(VEHICLE, AGREEMENT));
        const request = backend.expectOne(one);
        expect(request.request.method).toBe('GET');
        expect(request.request.params.keys()).toEqual([]);
        request.flush(entry);
        expect(await result).toEqual(entry);
      },
    );

    it.each([
      [403, undefined],
      [404, 'Vehicle.NotFound'],
      [404, VehicleAgreementErrorCodes.NotFound],
      [503, undefined],
    ])('passes on %s %s unchanged', async (status, code) => {
      expect(
        await failWith(
          firstValueFrom(api.getAgreement(VEHICLE, AGREEMENT)),
          one,
          status,
          code,
        ),
      ).toMatchObject({ status, errorCode: code ?? null });
    });

    it('escapes the ids in the path', () => {
      api.getAgreement('a/b', 'c?d').subscribe();
      backend
        .expectOne(`${root}/vehicles/a%2Fb/operating-agreements/c%3Fd`)
        .flush({});
    });
  });

  describe('verifyAgreement', () => {
    it('posts no body to …/verify and returns the 200 agreement', async () => {
      const active = aVehicleAgreement({ id: AGREEMENT, status: 'ACTIVE' });
      const result = firstValueFrom(api.verifyAgreement(VEHICLE, AGREEMENT));
      const request = backend.expectOne(`${one}/verify`);
      expect(request.request.method).toBe('POST');
      expect(request.request.body).toBeNull();
      request.flush(active);
      expect(await result).toEqual(active);
    });

    it.each([
      [403, VehicleVerificationErrorCodes.SelfVerification],
      [404, 'Vehicle.NotFound'],
      [404, VehicleAgreementErrorCodes.NotFound],
      [409, 'Vehicle.ConcurrentModification'],
      [422, 'Vehicle.Decommissioned'],
      [422, VehicleAgreementErrorCodes.NotPending],
      [422, VehicleAgreementErrorCodes.OwnerChanged],
      [422, VehicleAgreementErrorCodes.AlreadyEnded],
      [422, VehicleAgreementErrorCodes.Conflict],
      [500, undefined],
      [503, undefined],
    ])(
      'passes on %s %s unchanged and never sends it again',
      async (status, code) => {
        expect(
          await failWith(
            firstValueFrom(api.verifyAgreement(VEHICLE, AGREEMENT)),
            `${one}/verify`,
            status,
            code,
          ),
        ).toMatchObject({ status, errorCode: code ?? null });
      },
    );

    it('is not sent again after a network failure', async () => {
      const result = firstValueFrom(
        api.verifyAgreement(VEHICLE, AGREEMENT),
      ).catch((e: unknown) => e);
      backend
        .expectOne(`${one}/verify`)
        .error(new ProgressEvent('error'), { status: 0 });
      expect(toApiError(await result).status).toBe(0);
      backend.expectNone(() => true);
    });

    it('escapes the ids in the path', () => {
      api.verifyAgreement('a/b', 'c?d').subscribe();
      backend
        .expectOne(`${root}/vehicles/a%2Fb/operating-agreements/c%3Fd/verify`)
        .flush(aVehicleAgreement());
    });
  });

  describe('rejectAgreement', () => {
    it('posts the reason to …/reject and returns the 200 agreement', async () => {
      const rejected = aVehicleAgreement({
        id: AGREEMENT,
        status: 'REJECTED',
        rejectionReason: 'Thiếu hợp đồng gốc',
      });
      const result = firstValueFrom(
        api.rejectAgreement(VEHICLE, AGREEMENT, {
          reason: 'Thiếu hợp đồng gốc',
        }),
      );
      const request = backend.expectOne(`${one}/reject`);
      expect(request.request.method).toBe('POST');
      expect(request.request.body).toEqual({ reason: 'Thiếu hợp đồng gốc' });
      request.flush(rejected);
      expect(await result).toEqual(rejected);
    });

    it.each([
      [400, VehicleVerificationErrorCodes.ReasonRequired],
      [403, VehicleVerificationErrorCodes.SelfVerification],
      [404, VehicleAgreementErrorCodes.NotFound],
      [409, 'Vehicle.ConcurrentModification'],
      [422, VehicleAgreementErrorCodes.NotPending],
      [422, VehicleAgreementErrorCodes.ReasonInvalid],
      [503, undefined],
    ])(
      'passes on %s %s unchanged and never sends it again',
      async (status, code) => {
        expect(
          await failWith(
            firstValueFrom(
              api.rejectAgreement(VEHICLE, AGREEMENT, { reason: 'Lý do' }),
            ),
            `${one}/reject`,
            status,
            code,
          ),
        ).toMatchObject({ status, errorCode: code ?? null });
      },
    );

    it('requires a reason at compile time', () => {
      // @ts-expect-error: the reason is required.
      api.rejectAgreement(VEHICLE, AGREEMENT, {});
      backend.expectNone(() => true);
    });
  });
});
