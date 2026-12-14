import { HttpErrorResponse } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import {
  aPage,
  aVehicle,
  aVehicleAgreement,
  aVehicleOwnership,
  aVehicleSummary,
  someVehicleMasterData,
} from '@freight-platform/models/testing';
import {
  CreateVehicleAgreementRequest,
  MyVehicleAgreementListQuery,
  RegisterVehicleRequest,
  TransferVehicleOwnershipRequest,
  VEHICLE_AGREEMENT_REASON_MAX_LENGTH,
  VehicleAgreementErrorCodes,
  VehicleOwnershipErrorCodes,
} from '@freight-platform/models';
import { firstValueFrom } from 'rxjs';
import { describeApiError } from './api-error-messages';
import { toApiError } from './api-error';
import { provideApi } from './provide-api';
import { VehiclesApi } from './vehicles-api';

const VEHICLE = '0193a8c0-0000-7000-8000-0000000000f1';
const base = 'https://api.example.test';

const registration: RegisterVehicleRequest = {
  licensePlate: '51C12345',
  specification: {
    vehicleType: 'TRUCK',
    bodyType: 'BOX',
    manufacturer: null,
    model: null,
    manufactureYear: 2022,
    color: null,
    designGrossWeight: 15000,
    payloadCapacity: 8250.5,
    length: 9.5,
    width: 2.45,
    height: 3.2,
    volume: null,
    hasTrailer: false,
    trailerType: null,
    trailerGrossWeight: null,
    transmissionType: null,
    specialVehicleType: null,
  },
  ownerType: 'ORGANIZATION',
  ownerOrganizationId: '0193a8c0-0000-7000-8000-0000000000c1',
  ownershipStartDate: '2026-12-01',
};

describe('VehiclesApi', () => {
  let backend: HttpTestingController;
  let api: VehiclesApi;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideApi({ baseUrl: `${base}/` }),
        provideHttpClientTesting(),
      ],
    });
    backend = TestBed.inject(HttpTestingController);
    api = TestBed.inject(VehiclesApi);
  });

  // Also proves no method sends a request it was not asked to.
  afterEach(() => backend.verify());

  /** The single pending request, with its query parameters as a plain object. */
  function pending(url: string) {
    const request = backend.expectOne((r) => r.url === url);
    const params: Record<string, string[]> = {};
    for (const key of request.request.params.keys()) {
      params[key] = request.request.params.getAll(key) ?? [];
    }
    return { request, params };
  }

  it('requests nothing until a result is subscribed', () => {
    api.masterData();
    api.list({ status: 'ACTIVE' });
    api.get(VEHICLE);
    api.register(registration);
    backend.expectNone(() => true);
  });

  describe('masterData', () => {
    it('gets /api/vehicle-types with no parameters and returns the DTO unchanged', async () => {
      const data = someVehicleMasterData();
      const result = firstValueFrom(api.masterData());
      const { request, params } = pending(`${base}/api/vehicle-types`);
      expect(request.request.method).toBe('GET');
      expect(request.request.body).toBeNull();
      expect(params).toEqual({});
      request.flush(data);
      await expect(result).resolves.toEqual(data);
    });
  });

  describe('list', () => {
    it('sends no parameters when no filter is given, so the API defaults apply', async () => {
      const page = aPage([aVehicleSummary()], 1, 20);
      const result = firstValueFrom(api.list());
      const { request, params } = pending(`${base}/api/vehicles`);
      expect(request.request.method).toBe('GET');
      expect(request.request.urlWithParams).toBe(`${base}/api/vehicles`);
      expect(params).toEqual({});
      request.flush(page);
      await expect(result).resolves.toEqual(page);
    });

    it('sends every supported filter with its exact backend name', async () => {
      const result = firstValueFrom(
        api.list({
          status: 'DECOMMISSIONED',
          licensePlate: '51C',
          vehicleType: 'TRUCK',
          bodyType: 'BOX',
          page: 3,
          pageSize: 50,
        }),
      );
      const { request, params } = pending(`${base}/api/vehicles`);
      expect(params).toEqual({
        status: ['DECOMMISSIONED'],
        licensePlate: ['51C'],
        vehicleType: ['TRUCK'],
        bodyType: ['BOX'],
        page: ['3'],
        pageSize: ['50'],
      });
      request.flush(aPage([], 3, 50, 0));
      await expect(result).resolves.toEqual(aPage([], 3, 50, 0));
    });

    it('leaves out filters that are undefined, null or empty', () => {
      void firstValueFrom(
        api.list({
          status: null,
          licensePlate: '',
          vehicleType: undefined,
          bodyType: null,
          page: 2,
          pageSize: null,
        }),
      ).catch(() => undefined);
      const { request, params } = pending(`${base}/api/vehicles`);
      expect(params).toEqual({ page: ['2'] });
      request.flush(aPage([]));
    });

    it('keeps a zero page or page size, so the API can reject it (400 Paging.Invalid)', () => {
      void firstValueFrom(api.list({ page: 0, pageSize: 0 })).catch(
        () => undefined,
      );
      const { request, params } = pending(`${base}/api/vehicles`);
      expect(params).toEqual({ page: ['0'], pageSize: ['0'] });
      request.flush(null, { status: 400, statusText: 'Bad Request' });
    });

    it('URL-encodes filter values as single query values', () => {
      void firstValueFrom(
        api.list({ licensePlate: '51C-123.45 &x=1#y', vehicleType: 'A+B' }),
      ).catch(() => undefined);
      const { request, params } = pending(`${base}/api/vehicles`);
      expect(params).toEqual({
        licensePlate: ['51C-123.45 &x=1#y'],
        vehicleType: ['A+B'],
      });
      const encoded = request.request.urlWithParams;
      // `&` and `#` are escaped; Angular keeps `=` inside a value, which is unambiguous.
      expect(encoded).toContain('licensePlate=51C-123.45%20%26x=1%23y&');
      expect(encoded).toContain('vehicleType=A%2BB');
      expect(encoded).not.toContain('&x=1');
      expect(encoded).not.toContain('#');
      request.flush(aPage([]));
    });

    it('sends the plate as typed: the API normalizes it', () => {
      void firstValueFrom(api.list({ licensePlate: ' 51c ' })).catch(
        () => undefined,
      );
      const { request, params } = pending(`${base}/api/vehicles`);
      expect(params).toEqual({ licensePlate: [' 51c '] });
      request.flush(aPage([]));
    });
  });

  describe('get', () => {
    it('gets one vehicle by id and returns the VehicleDto unchanged', async () => {
      const vehicle = aVehicle({ id: VEHICLE, relation: 'OPERATOR' });
      const result = firstValueFrom(api.get(VEHICLE));
      const { request, params } = pending(`${base}/api/vehicles/${VEHICLE}`);
      expect(request.request.method).toBe('GET');
      expect(params).toEqual({});
      request.flush(vehicle);
      await expect(result).resolves.toEqual(vehicle);
    });

    it('keeps the permissions the API listed, in its order', async () => {
      const vehicle = aVehicle({
        permissions: ['VEHICLES.VEHICLE.READ', 'VEHICLES.FUTURE.CODE'],
      });
      const result = firstValueFrom(api.get(VEHICLE));
      backend.expectOne(`${base}/api/vehicles/${VEHICLE}`).flush(vehicle);
      expect((await result).permissions).toEqual([
        'VEHICLES.VEHICLE.READ',
        'VEHICLES.FUTURE.CODE',
      ]);
    });

    it.each([
      ['missing', undefined],
      ['null', null],
      ['not a list', 'VEHICLES.VEHICLE.MANAGE'],
    ])(
      'reads %s permissions (an API before the contract) as none',
      async (_, permissions) => {
        const rest: Record<string, unknown> = { ...aVehicle() };
        delete rest['permissions'];
        const body =
          permissions === undefined ? rest : { ...rest, permissions };
        const result = firstValueFrom(api.get(VEHICLE));
        backend.expectOne(`${base}/api/vehicles/${VEHICLE}`).flush(body);
        expect((await result).permissions).toEqual([]);
      },
    );

    it('drops entries that are not strings', async () => {
      const result = firstValueFrom(api.get(VEHICLE));
      backend.expectOne(`${base}/api/vehicles/${VEHICLE}`).flush({
        ...aVehicle(),
        permissions: ['VEHICLES.VEHICLE.READ', 7, null],
      });
      expect((await result).permissions).toEqual(['VEHICLES.VEHICLE.READ']);
    });

    it('encodes the id as a single path segment', () => {
      void firstValueFrom(api.get('../vehicle-types?x=1')).catch(
        () => undefined,
      );
      backend
        .expectOne(`${base}/api/vehicles/..%2Fvehicle-types%3Fx%3D1`)
        .flush(null, { status: 404, statusText: 'Not Found' });
    });
  });

  describe('register', () => {
    it('posts the request body unchanged to /api/vehicles and returns the 201 VehicleDto', async () => {
      const vehicle = aVehicle({ ownershipStatus: 'PENDING_VERIFICATION' });
      const result = firstValueFrom(api.register(registration));
      const request = backend.expectOne(`${base}/api/vehicles`);
      expect(request.request.method).toBe('POST');
      expect(request.request.params.keys()).toEqual([]);
      expect(request.request.body).toEqual(registration);
      // Every property is sent, optional ones as null.
      expect(Object.keys(request.request.body.specification)).toHaveLength(17);
      request.flush(vehicle, { status: 201, statusText: 'Created' });
      expect(await result).toEqual(vehicle);
    });

    it('reads a registration answer without permissions as none', async () => {
      const rest: Record<string, unknown> = { ...aVehicle() };
      delete rest['permissions'];
      const result = firstValueFrom(api.register(registration));
      backend
        .expectOne(`${base}/api/vehicles`)
        .flush(rest, { status: 201, statusText: 'Created' });
      expect((await result).permissions).toEqual([]);
    });

    it('sends the request once and passes on a 409 with its errorCode', async () => {
      const result = firstValueFrom(api.register(registration)).catch(
        (e: unknown) => e,
      );
      backend.expectOne(`${base}/api/vehicles`).flush(
        {
          status: 409,
          errorCode: 'Vehicle.LicensePlateInUse',
          traceId: 't-1',
        },
        { status: 409, statusText: 'Conflict' },
      );
      expect(toApiError(await result)).toMatchObject({
        status: 409,
        errorCode: 'Vehicle.LicensePlateInUse',
        traceId: 't-1',
      });
      backend.expectNone(() => true);
    });
  });

  describe('update', () => {
    const update = { specification: registration.specification };

    it('puts { specification } to /api/vehicles/{id} and returns the 200 VehicleDto', async () => {
      const vehicle = aVehicle({ id: VEHICLE, payloadCapacity: 8250.5 });
      const result = firstValueFrom(api.update(VEHICLE, update));
      const request = backend.expectOne(`${base}/api/vehicles/${VEHICLE}`);
      expect(request.request.method).toBe('PUT');
      expect(request.request.params.keys()).toEqual([]);
      expect(request.request.body).toEqual(update);
      // Only the specification: no plate, owner, status or permissions.
      expect(Object.keys(request.request.body)).toEqual(['specification']);
      expect(Object.keys(request.request.body.specification)).toHaveLength(17);
      request.flush(vehicle);
      expect(await result).toEqual(vehicle);
    });

    it('returns the permissions of the answer, not the ones held before', async () => {
      const result = firstValueFrom(api.update(VEHICLE, update));
      backend
        .expectOne(`${base}/api/vehicles/${VEHICLE}`)
        .flush(aVehicle({ permissions: ['VEHICLES.VEHICLE.READ'] }));
      expect((await result).permissions).toEqual(['VEHICLES.VEHICLE.READ']);
    });

    it('reads an update answer without permissions as none', async () => {
      const rest: Record<string, unknown> = { ...aVehicle() };
      delete rest['permissions'];
      const result = firstValueFrom(api.update(VEHICLE, update));
      backend.expectOne(`${base}/api/vehicles/${VEHICLE}`).flush(rest);
      expect((await result).permissions).toEqual([]);
    });

    it('encodes the id as a single path segment', () => {
      api.update('../vehicle-types', update).subscribe({ error: () => null });
      backend
        .expectOne(`${base}/api/vehicles/..%2Fvehicle-types`)
        .flush(null, { status: 404, statusText: 'Not Found' });
    });

    it('sends the request once and passes on a 422 with its errorCode', async () => {
      const result = firstValueFrom(api.update(VEHICLE, update)).catch(
        (e: unknown) => e,
      );
      backend
        .expectOne(`${base}/api/vehicles/${VEHICLE}`)
        .flush(
          { status: 422, errorCode: 'Vehicle.Decommissioned', traceId: 't-2' },
          { status: 422, statusText: 'Unprocessable Entity' },
        );
      expect(toApiError(await result)).toMatchObject({
        status: 422,
        errorCode: 'Vehicle.Decommissioned',
        traceId: 't-2',
      });
      backend.expectNone(() => true);
    });
  });

  describe('changeStatus', () => {
    const statusUrl = `${base}/api/vehicles/${VEHICLE}/status`;

    it('posts { status } to /api/vehicles/{id}/status and returns the 200 VehicleDto', async () => {
      const vehicle = aVehicle({ id: VEHICLE, status: 'INACTIVE' });
      const result = firstValueFrom(
        api.changeStatus(VEHICLE, { status: 'INACTIVE' }),
      );
      const request = backend.expectOne(statusUrl);
      expect(request.request.method).toBe('POST');
      expect(request.request.params.keys()).toEqual([]);
      // Only the status: nothing else of the vehicle is sent.
      expect(request.request.body).toEqual({ status: 'INACTIVE' });
      request.flush(vehicle);
      expect(await result).toEqual(vehicle);
    });

    it.each(['ACTIVE', 'INACTIVE', 'DECOMMISSIONED'] as const)(
      'sends the target status %s as given',
      (status) => {
        api.changeStatus(VEHICLE, { status }).subscribe();
        const request = backend.expectOne(statusUrl);
        expect(request.request.body).toEqual({ status });
        request.flush(aVehicle({ status }));
      },
    );

    it('returns the permissions of the answer, not the ones held before', async () => {
      const result = firstValueFrom(
        api.changeStatus(VEHICLE, { status: 'DECOMMISSIONED' }),
      );
      backend.expectOne(statusUrl).flush(
        aVehicle({
          status: 'DECOMMISSIONED',
          permissions: ['VEHICLES.VEHICLE.READ'],
        }),
      );
      expect((await result).permissions).toEqual(['VEHICLES.VEHICLE.READ']);
    });

    it('reads a status answer without permissions as none', async () => {
      const rest: Record<string, unknown> = { ...aVehicle() };
      delete rest['permissions'];
      const result = firstValueFrom(
        api.changeStatus(VEHICLE, { status: 'ACTIVE' }),
      );
      backend.expectOne(statusUrl).flush(rest);
      expect((await result).permissions).toEqual([]);
    });

    it('encodes the id as a single path segment', () => {
      api
        .changeStatus('../vehicle-types', { status: 'ACTIVE' })
        .subscribe({ error: () => null });
      backend
        .expectOne(`${base}/api/vehicles/..%2Fvehicle-types/status`)
        .flush(null, { status: 404, statusText: 'Not Found' });
    });

    it.each([500, 503, 0])(
      'sends the request once and never repeats it after a %s',
      async (status) => {
        const result = firstValueFrom(
          api.changeStatus(VEHICLE, { status: 'INACTIVE' }),
        ).catch((e: unknown) => e);
        const request = backend.expectOne(statusUrl);
        if (status === 0) {
          request.error(new ProgressEvent('error'));
        } else {
          request.flush(null, { status, statusText: 'Error' });
        }
        expect(toApiError(await result).status).toBe(status);
        backend.expectNone(() => true);
      },
    );

    it('passes on a 422 with its errorCode and traceId', async () => {
      const result = firstValueFrom(
        api.changeStatus(VEHICLE, { status: 'ACTIVE' }),
      ).catch((e: unknown) => e);
      backend
        .expectOne(statusUrl)
        .flush(
          { status: 422, errorCode: 'Vehicle.StatusUnchanged', traceId: 't-3' },
          { status: 422, statusText: 'Unprocessable Entity' },
        );
      expect(toApiError(await result)).toMatchObject({
        status: 422,
        errorCode: 'Vehicle.StatusUnchanged',
        traceId: 't-3',
      });
      backend.expectNone(() => true);
    });
  });

  describe('ownerships', () => {
    const OWNERSHIP = '0193a8c0-0000-7000-8000-0000000000b1';
    const ownerships = `${base}/api/vehicles/${VEHICLE}/ownerships`;
    const BUYER = '0193a8c0-0000-7000-8000-0000000000a9';
    const ORG = '0193a8c0-0000-7000-8000-0000000000c1';

    /** Answers the only open request with an error; returns it as caught. */
    async function failWith(
      source: Promise<unknown>,
      url: string,
      status: number,
      errorCode?: string,
    ) {
      backend
        .expectOne(url)
        .flush(
          { status, errorCode, traceId: 't-own' },
          { status, statusText: 'Error' },
        );
      const error = await source.catch((e: unknown) => e);
      backend.expectNone(() => true);
      return toApiError(error);
    }

    describe('ownershipHistory', () => {
      it('gets /api/vehicles/{id}/ownerships without paging by default', async () => {
        const page = aPage([
          aVehicleOwnership({ status: 'VERIFIED' }),
          aVehicleOwnership({ id: OWNERSHIP, status: 'REJECTED' }),
        ]);
        const result = firstValueFrom(api.ownershipHistory(VEHICLE));
        const request = backend.expectOne(ownerships);
        expect(request.request.method).toBe('GET');
        expect(request.request.params.keys()).toEqual([]);
        request.flush(page);
        expect(await result).toEqual(page);
      });

      it('sends page and pageSize, and leaves out what is not set', () => {
        api.ownershipHistory(VEHICLE, { page: 2, pageSize: 50 }).subscribe();
        const request = backend.expectOne((r) => r.url === ownerships);
        expect(request.request.params.get('page')).toBe('2');
        expect(request.request.params.get('pageSize')).toBe('50');
        request.flush(aPage([]));

        api.ownershipHistory(VEHICLE, { pageSize: 5 }).subscribe();
        const second = backend.expectOne((r) => r.url === ownerships);
        expect(second.request.params.keys()).toEqual(['pageSize']);
        second.flush(aPage([]));
      });

      it('reads an empty history as an empty page', async () => {
        const result = firstValueFrom(api.ownershipHistory(VEHICLE));
        backend.expectOne(ownerships).flush(aPage([]));
        expect((await result).items).toEqual([]);
      });

      it('passes on the 403 an operator gets', async () => {
        expect(
          await failWith(
            firstValueFrom(api.ownershipHistory(VEHICLE)),
            ownerships,
            403,
            'Vehicle.Forbidden',
          ),
        ).toMatchObject({ status: 403, errorCode: 'Vehicle.Forbidden' });
      });

      it('passes on 400 Paging.Invalid', async () => {
        const url = `${ownerships}?page=0`;
        expect(
          await failWith(
            firstValueFrom(api.ownershipHistory(VEHICLE, { page: 0 })),
            url,
            400,
            VehicleOwnershipErrorCodes.PagingInvalid,
          ),
        ).toMatchObject({ status: 400, errorCode: 'Paging.Invalid' });
      });
    });

    describe('currentOwnership', () => {
      it('gets /api/vehicles/{id}/ownerships/current', async () => {
        const verified = aVehicleOwnership({
          status: 'VERIFIED',
          verifiedAt: '2026-12-02T08:00:00+00:00',
        });
        const result = firstValueFrom(api.currentOwnership(VEHICLE));
        const request = backend.expectOne(`${ownerships}/current`);
        expect(request.request.method).toBe('GET');
        expect(request.request.params.keys()).toEqual([]);
        request.flush(verified);
        expect(await result).toEqual(verified);
      });

      it.each([
        [404, VehicleOwnershipErrorCodes.NoVerifiedOwner],
        [404, 'Vehicle.NotFound'],
        [403, 'Vehicle.Forbidden'],
        [401, undefined],
      ])('passes on %s %s as an error, unchanged', async (status, code) => {
        expect(
          await failWith(
            firstValueFrom(api.currentOwnership(VEHICLE)),
            `${ownerships}/current`,
            status,
            code,
          ),
        ).toMatchObject({ status, errorCode: code ?? null, traceId: 't-own' });
      });
    });

    describe('claimOwnership', () => {
      it('posts { ownershipStartDate, supportingDocumentId } and returns the 201 claim', async () => {
        const claim = aVehicleOwnership();
        const body = {
          ownershipStartDate: '2026-12-01',
          supportingDocumentId: '0193a8c0-0000-7000-8000-0000000000d1',
        };
        const result = firstValueFrom(api.claimOwnership(VEHICLE, body));
        const request = backend.expectOne(ownerships);
        expect(request.request.method).toBe('POST');
        expect(request.request.body).toEqual(body);
        request.flush(claim, { status: 201, statusText: 'Created' });
        expect(await result).toEqual(claim);
      });

      it('sends only the date when there is no document', () => {
        api
          .claimOwnership(VEHICLE, { ownershipStartDate: '2026-12-01' })
          .subscribe();
        const request = backend.expectOne(ownerships);
        expect(request.request.body).toEqual({
          ownershipStartDate: '2026-12-01',
        });
        request.flush(aVehicleOwnership(), {
          status: 201,
          statusText: 'Created',
        });
      });

      it.each([
        [400, VehicleOwnershipErrorCodes.DocumentNotUsable],
        [403, 'Vehicle.Forbidden'],
        [404, 'Vehicle.NotFound'],
        [409, 'Vehicle.ConcurrentModification'],
        [422, VehicleOwnershipErrorCodes.AlreadyVerified],
        [422, VehicleOwnershipErrorCodes.ClaimPending],
        [422, VehicleOwnershipErrorCodes.StartInFuture],
        [422, 'Vehicle.PartyNotActive'],
      ])('passes on %s %s and never sends it again', async (status, code) => {
        expect(
          await failWith(
            firstValueFrom(
              api.claimOwnership(VEHICLE, { ownershipStartDate: '2026-12-01' }),
            ),
            ownerships,
            status,
            code,
          ),
        ).toMatchObject({ status, errorCode: code });
      });

      it.each([500, 503])(
        'never repeats a claim after a %s',
        async (status) => {
          expect(
            (
              await failWith(
                firstValueFrom(
                  api.claimOwnership(VEHICLE, {
                    ownershipStartDate: '2026-12-01',
                  }),
                ),
                ownerships,
                status,
              )
            ).status,
          ).toBe(status);
        },
      );
    });

    describe('transferOwnership', () => {
      const toUser: TransferVehicleOwnershipRequest = {
        newOwnerType: 'USER',
        newOwnerUserId: BUYER,
        transferDate: '2026-12-10',
      };
      const toOrganization: TransferVehicleOwnershipRequest = {
        newOwnerType: 'ORGANIZATION',
        newOwnerOrganizationId: ORG,
        transferDate: '2026-12-10',
        supportingDocumentId: '0193a8c0-0000-7000-8000-0000000000d1',
      };

      it.each([
        ['a user', toUser],
        ['an organization', toOrganization],
      ])(
        'posts the transfer to %s as given and returns the 201 record',
        async (_, body) => {
          const transfer = aVehicleOwnership({
            claimType: 'TRANSFER',
            ownerType: body.newOwnerType,
          });
          const result = firstValueFrom(api.transferOwnership(VEHICLE, body));
          const request = backend.expectOne(`${ownerships}/transfers`);
          expect(request.request.method).toBe('POST');
          expect(request.request.body).toEqual(body);
          request.flush(transfer, { status: 201, statusText: 'Created' });
          expect(await result).toEqual(transfer);
        },
      );

      it('requires exactly the id of the new owner type (compile-time)', () => {
        // @ts-expect-error: a USER transfer names a user, not an organization.
        const wrong: TransferVehicleOwnershipRequest = {
          newOwnerType: 'USER',
          newOwnerOrganizationId: ORG,
          transferDate: '2026-12-10',
        };
        // @ts-expect-error: an ORGANIZATION transfer cannot also name a user.
        const both: TransferVehicleOwnershipRequest = {
          newOwnerType: 'ORGANIZATION',
          newOwnerOrganizationId: ORG,
          newOwnerUserId: BUYER,
          transferDate: '2026-12-10',
        };
        expect([wrong, both]).toHaveLength(2);
      });

      it('sends explicit nulls as given: the other owner id and no document', () => {
        const body: TransferVehicleOwnershipRequest = {
          newOwnerType: 'USER',
          newOwnerUserId: BUYER,
          newOwnerOrganizationId: null,
          transferDate: '2026-12-10',
          supportingDocumentId: null,
        };
        api.transferOwnership(VEHICLE, body).subscribe();
        const request = backend.expectOne(`${ownerships}/transfers`);
        expect(request.request.body).toEqual(body);
        request.flush(aVehicleOwnership({ claimType: 'TRANSFER' }), {
          status: 201,
          statusText: 'Created',
        });
      });

      it('sends the transfer date as the DateOnly string it is given', () => {
        const asDate: TransferVehicleOwnershipRequest = {
          ...toUser,
          // A DateOnly is a yyyy-MM-dd string, never a Date (which would
          // serialize with a time and a time zone).
          // @ts-expect-error: Date is not assignable to string.
          transferDate: new Date(Date.UTC(2026, 11, 10)),
        };
        expect(asDate).toBeDefined();

        api.transferOwnership(VEHICLE, toUser).subscribe();
        const request = backend.expectOne(`${ownerships}/transfers`);
        expect(JSON.stringify(request.request.body)).toBe(
          `{"newOwnerType":"USER","newOwnerUserId":"${BUYER}","transferDate":"2026-12-10"}`,
        );
        request.flush(aVehicleOwnership({ claimType: 'TRANSFER' }), {
          status: 201,
          statusText: 'Created',
        });
      });

      it('passes on a 400 model validation ProblemDetails unchanged, with its field errors', async () => {
        const problem = {
          type: 'https://tools.ietf.org/html/rfc9110#section-15.5.1',
          title: 'One or more validation errors occurred.',
          status: 400,
          errors: { TransferDate: ['The TransferDate field is required.'] },
          traceId: 't-own',
        };
        const result = firstValueFrom(
          api.transferOwnership(VEHICLE, toUser),
        ).catch((e: unknown) => e);
        backend
          .expectOne(`${ownerships}/transfers`)
          .flush(problem, { status: 400, statusText: 'Bad Request' });
        const error = await result;
        expect((error as HttpErrorResponse).error).toEqual(problem);
        const described = describeApiError(error);
        expect(described.kind).toBe('validation');
        expect(Object.keys(described.fieldErrors)).toEqual(['transferDate']);
        backend.expectNone(() => true);
      });

      it.each([
        [400, VehicleOwnershipErrorCodes.PartyTypeInvalid],
        [400, VehicleOwnershipErrorCodes.PartyNotFound],
        [400, VehicleOwnershipErrorCodes.DocumentNotUsable],
        [403, 'Vehicle.Forbidden'],
        [404, 'Vehicle.NotFound'],
        [409, 'Vehicle.ConcurrentModification'],
        [422, 'Vehicle.PartyNotActive'],
        [422, 'Vehicle.Decommissioned'],
        [422, VehicleOwnershipErrorCodes.NotVerified],
        [422, VehicleOwnershipErrorCodes.ClaimPending],
        [422, VehicleOwnershipErrorCodes.TransferToSameOwner],
        [422, VehicleOwnershipErrorCodes.PeriodsOverlap],
        [422, VehicleOwnershipErrorCodes.StartInFuture],
      ])('passes on %s %s and never sends it again', async (status, code) => {
        expect(
          await failWith(
            firstValueFrom(api.transferOwnership(VEHICLE, toUser)),
            `${ownerships}/transfers`,
            status,
            code,
          ),
        ).toMatchObject({ status, errorCode: code });
      });

      it.each([500, 503])(
        'never repeats a transfer after a %s',
        async (status) => {
          expect(
            (
              await failWith(
                firstValueFrom(api.transferOwnership(VEHICLE, toUser)),
                `${ownerships}/transfers`,
                status,
              )
            ).status,
          ).toBe(status);
        },
      );

      it('never repeats a transfer after a network failure', async () => {
        const result = firstValueFrom(
          api.transferOwnership(VEHICLE, toUser),
        ).catch((e: unknown) => e);
        backend
          .expectOne(`${ownerships}/transfers`)
          .error(new ProgressEvent('error'));
        expect(toApiError(await result).status).toBe(0);
        backend.expectNone(() => true);
      });
    });

    describe('withdrawOwnership', () => {
      const url = `${ownerships}/${OWNERSHIP}/withdraw`;

      it('posts no body to …/ownerships/{ownershipId}/withdraw and returns the 200 record', async () => {
        const cancelled = aVehicleOwnership({
          id: OWNERSHIP,
          status: 'CANCELLED',
        });
        const result = firstValueFrom(
          api.withdrawOwnership(VEHICLE, OWNERSHIP),
        );
        const request = backend.expectOne(url);
        expect(request.request.method).toBe('POST');
        expect(request.request.body).toBeNull();
        request.flush(cancelled);
        expect(await result).toEqual(cancelled);
      });

      it('encodes both ids as single path segments', () => {
        api.withdrawOwnership('../x', 'a/b').subscribe({ error: () => null });
        backend
          .expectOne(`${base}/api/vehicles/..%2Fx/ownerships/a%2Fb/withdraw`)
          .flush(null, { status: 404, statusText: 'Not Found' });
      });

      it.each([
        [403, 'Vehicle.Forbidden'],
        [404, VehicleOwnershipErrorCodes.NotFound],
        [409, 'Vehicle.ConcurrentModification'],
        [422, VehicleOwnershipErrorCodes.NotPending],
        [422, 'Vehicle.Decommissioned'],
      ])('passes on %s %s and never sends it again', async (status, code) => {
        expect(
          await failWith(
            firstValueFrom(api.withdrawOwnership(VEHICLE, OWNERSHIP)),
            url,
            status,
            code,
          ),
        ).toMatchObject({ status, errorCode: code });
      });
    });

    it('encodes the vehicle id as a single path segment on every ownership route', () => {
      const enc = `${base}/api/vehicles/..%2Fvehicle-types/ownerships`;
      api.ownershipHistory('../vehicle-types').subscribe({ error: () => null });
      api.currentOwnership('../vehicle-types').subscribe({ error: () => null });
      api
        .claimOwnership('../vehicle-types', {
          ownershipStartDate: '2026-12-01',
        })
        .subscribe({ error: () => null });
      api
        .transferOwnership('../vehicle-types', toUserRequest())
        .subscribe({ error: () => null });
      for (const url of [enc, `${enc}/current`, enc, `${enc}/transfers`]) {
        backend
          .match(url)[0]
          ?.flush(null, { status: 404, statusText: 'Not Found' });
      }
      backend.expectNone(() => true);

      function toUserRequest(): TransferVehicleOwnershipRequest {
        return {
          newOwnerType: 'USER',
          newOwnerUserId: BUYER,
          transferDate: '2026-12-10',
        };
      }
    });
  });

  describe('operating agreements', () => {
    const AGREEMENT = '0193a8c0-0000-7000-8000-0000000000e1';
    const ORG = '0193a8c0-0000-7000-8000-0000000000c1';
    const OPERATOR = '0193a8c0-0000-7000-8000-0000000000a9';
    const agreements = `${base}/api/vehicles/${VEHICLE}/operating-agreements`;
    const one = `${agreements}/${AGREEMENT}`;
    const mine = `${base}/api/vehicle-operating-agreements`;

    /** Answers the only open request with an error; returns it as caught. */
    async function failWith(
      source: Promise<unknown>,
      url: string,
      status: number,
      errorCode?: string,
    ) {
      backend
        .expectOne((r) => r.urlWithParams === url)
        .flush(
          { status, errorCode, traceId: 't-agr' },
          { status, statusText: 'Error' },
        );
      const error = await source.catch((e: unknown) => e);
      // Never sent again by the service.
      backend.expectNone(() => true);
      return toApiError(error);
    }

    it('requests nothing until a result is subscribed', () => {
      api.createAgreement(VEHICLE, {
        agreementType: 'OWNER_OPERATED',
        startDate: '2026-12-15',
      });
      api.listAgreements(VEHICLE);
      api.getAgreement(VEHICLE, AGREEMENT);
      api.submitAgreement(VEHICLE, AGREEMENT);
      api.terminateAgreement(VEHICLE, AGREEMENT);
      api.listMyAgreements();
      backend.expectNone(() => true);
    });

    describe('createAgreement', () => {
      const lease: CreateVehicleAgreementRequest = {
        agreementType: 'LEASE',
        operatorType: 'ORGANIZATION',
        operatorOrganizationId: ORG,
        startDate: '2026-12-15',
        endDate: '2027-12-14',
        agreementDocumentId: '0193a8c0-0000-7000-8000-0000000000d1',
      };
      const service: CreateVehicleAgreementRequest = {
        agreementType: 'SERVICE_CONTRACT',
        operatorType: 'USER',
        operatorUserId: OPERATOR,
        startDate: '2026-12-15',
      };

      it.each([
        ['an organization operator', lease],
        ['a user operator', service],
      ])(
        'posts the agreement with %s as given and returns the 201 draft',
        async (_, body) => {
          const draft = aVehicleAgreement({
            agreementType: body.agreementType,
          });
          const result = firstValueFrom(api.createAgreement(VEHICLE, body));
          const request = backend.expectOne(agreements);
          expect(request.request.method).toBe('POST');
          expect(request.request.body).toEqual(body);
          request.flush(draft, { status: 201, statusText: 'Created' });
          expect(await result).toEqual(draft);
        },
      );

      it('sends no operator field at all for OWNER_OPERATED', () => {
        api
          .createAgreement(VEHICLE, {
            agreementType: 'OWNER_OPERATED',
            startDate: '2026-12-15',
          })
          .subscribe();
        const request = backend.expectOne(agreements);
        const body = request.request.body as Record<string, unknown>;
        expect(body).toEqual({
          agreementType: 'OWNER_OPERATED',
          startDate: '2026-12-15',
        });
        for (const key of [
          'operatorType',
          'operatorUserId',
          'operatorOrganizationId',
        ]) {
          expect(key in body).toBe(false);
        }
        // Serialized, nothing is added either.
        expect(JSON.parse(request.request.serializeBody() as string)).toEqual(
          body,
        );
        request.flush(
          aVehicleAgreement({
            agreementType: 'OWNER_OPERATED',
            operatorType: 'USER',
            operatorUserId: '0193a8c0-0000-7000-8000-0000000000a1',
            operatorOrganizationId: null,
          }),
          { status: 201, statusText: 'Created' },
        );
      });

      it('sends the dates as the DateOnly strings given, and explicit nulls as given', () => {
        const body: CreateVehicleAgreementRequest = {
          agreementType: 'AFFILIATION',
          operatorType: 'ORGANIZATION',
          operatorOrganizationId: ORG,
          operatorUserId: null,
          startDate: '2026-12-15',
          endDate: null,
          agreementDocumentId: null,
        };
        api.createAgreement(VEHICLE, body).subscribe();
        const request = backend.expectOne(agreements);
        expect(request.request.body).toEqual(body);
        expect(
          JSON.parse(request.request.serializeBody() as string),
        ).toMatchObject({ startDate: '2026-12-15', endDate: null });
        request.flush(aVehicleAgreement(), {
          status: 201,
          statusText: 'Created',
        });
      });

      it.each([
        [400, VehicleAgreementErrorCodes.TypeInvalid],
        [400, VehicleAgreementErrorCodes.PartyTypeInvalid],
        [400, VehicleAgreementErrorCodes.PartyNotFound],
        [400, VehicleAgreementErrorCodes.DocumentNotUsable],
        [403, 'Vehicle.Forbidden'],
        [404, 'Vehicle.NotFound'],
        [409, 'Vehicle.ConcurrentModification'],
        [422, VehicleAgreementErrorCodes.OwnershipNotVerified],
        [422, VehicleAgreementErrorCodes.OperatorInvalid],
        [422, VehicleAgreementErrorCodes.DatesInvalid],
        [422, VehicleAgreementErrorCodes.StartsBeforeOwnership],
        [422, 'Vehicle.PartyNotActive'],
        [422, 'Vehicle.Decommissioned'],
      ])('passes on %s %s and never sends it again', async (status, code) => {
        expect(
          await failWith(
            firstValueFrom(api.createAgreement(VEHICLE, lease)),
            agreements,
            status,
            code,
          ),
        ).toMatchObject({ status, errorCode: code, traceId: 't-agr' });
      });

      it('passes on a 5xx and a network failure once: the outcome is unknown', async () => {
        const failed = firstValueFrom(api.createAgreement(VEHICLE, lease));
        backend
          .expectOne(agreements)
          .flush(null, { status: 503, statusText: 'Unavailable' });
        expect(toApiError(await failed.catch((e: unknown) => e))).toMatchObject(
          { status: 503 },
        );

        const lost = firstValueFrom(api.createAgreement(VEHICLE, lease));
        backend.expectOne(agreements).error(new ProgressEvent('error'));
        expect(toApiError(await lost.catch((e: unknown) => e))).toMatchObject({
          status: 0,
        });
        backend.expectNone(() => true);
      });
    });

    describe('listAgreements', () => {
      it('gets the vehicle agreements with no parameters by default', async () => {
        const page = aPage([
          aVehicleAgreement({ status: 'ACTIVE' }),
          aVehicleAgreement({ status: 'TERMINATED' }),
        ]);
        const result = firstValueFrom(api.listAgreements(VEHICLE));
        const request = backend.expectOne(agreements);
        expect(request.request.method).toBe('GET');
        expect(request.request.params.keys()).toEqual([]);
        request.flush(page);
        expect(await result).toEqual(page);
      });

      it('sends status, page and pageSize with their backend names', () => {
        api
          .listAgreements(VEHICLE, {
            status: 'PENDING_VERIFICATION',
            page: 2,
            pageSize: 50,
          })
          .subscribe();
        const { request, params } = pending(agreements);
        expect(params).toEqual({
          status: ['PENDING_VERIFICATION'],
          page: ['2'],
          pageSize: ['50'],
        });
        request.flush(aPage([]));
      });

      it('leaves out what is undefined, null or empty, and keeps a zero page', () => {
        api
          .listAgreements(VEHICLE, {
            status: undefined,
            page: null as unknown as number,
            pageSize: 5,
          })
          .subscribe();
        const first = pending(agreements);
        expect(first.params).toEqual({ pageSize: ['5'] });
        first.request.flush(aPage([]));

        api
          .listAgreements(VEHICLE, {
            status: '' as unknown as 'ACTIVE',
            page: 0,
          })
          .subscribe({ error: () => null });
        const second = pending(agreements);
        expect(second.params).toEqual({ page: ['0'] });
        second.request.flush(null, { status: 400, statusText: 'Bad Request' });
      });

      it('reads an empty list as an empty page', async () => {
        const result = firstValueFrom(api.listAgreements(VEHICLE));
        backend.expectOne(agreements).flush(aPage([]));
        expect((await result).items).toEqual([]);
      });

      it.each([
        [
          `${agreements}?status=SIGNED`,
          400,
          'Agreement.StatusInvalid',
          'SIGNED',
        ],
        [`${agreements}?page=0`, 400, 'Paging.Invalid', undefined],
        [agreements, 403, 'Vehicle.Forbidden', undefined],
        [agreements, 404, 'Vehicle.NotFound', undefined],
      ])('passes on %s → %s %s', async (url, status, code, statusFilter) => {
        const filter =
          statusFilter !== undefined
            ? { status: statusFilter as 'ACTIVE' }
            : url.endsWith('page=0')
              ? { page: 0 }
              : {};
        expect(
          await failWith(
            firstValueFrom(api.listAgreements(VEHICLE, filter)),
            url,
            status,
            code,
          ),
        ).toMatchObject({ status, errorCode: code });
      });
    });

    describe('getAgreement', () => {
      it('gets one agreement and returns the AgreementDto unchanged', async () => {
        const agreement = aVehicleAgreement({
          id: AGREEMENT,
          status: 'ACTIVE',
        });
        const result = firstValueFrom(api.getAgreement(VEHICLE, AGREEMENT));
        const request = backend.expectOne(one);
        expect(request.request.method).toBe('GET');
        expect(request.request.params.keys()).toEqual([]);
        request.flush(agreement);
        expect(await result).toEqual(agreement);
      });

      it.each([true, false])(
        'passes canTerminate=%s on as the API computed it, for list items too',
        async (canTerminate) => {
          const agreement = aVehicleAgreement({
            id: AGREEMENT,
            status: 'ACTIVE',
            canTerminate,
          });
          const one$ = firstValueFrom(api.getAgreement(VEHICLE, AGREEMENT));
          backend.expectOne(one).flush(agreement);
          expect((await one$).canTerminate).toBe(canTerminate);

          const list$ = firstValueFrom(api.listAgreements(VEHICLE));
          backend.expectOne(agreements).flush(aPage([agreement]));
          expect((await list$).items[0].canTerminate).toBe(canTerminate);
        },
      );

      it.each([
        [403, 'Vehicle.Forbidden'],
        [404, VehicleAgreementErrorCodes.NotFound],
        [404, 'Vehicle.NotFound'],
      ])('passes on %s %s', async (status, code) => {
        expect(
          await failWith(
            firstValueFrom(api.getAgreement(VEHICLE, AGREEMENT)),
            one,
            status,
            code,
          ),
        ).toMatchObject({ status, errorCode: code });
      });
    });

    describe('submitAgreement', () => {
      it('posts no body to …/{agreementId}/submit and returns the 200 agreement', async () => {
        const submitted = aVehicleAgreement({
          id: AGREEMENT,
          status: 'PENDING_VERIFICATION',
          submittedAt: '2026-12-11T09:00:00+00:00',
        });
        const result = firstValueFrom(api.submitAgreement(VEHICLE, AGREEMENT));
        const request = backend.expectOne(`${one}/submit`);
        expect(request.request.method).toBe('POST');
        expect(request.request.body).toBeNull();
        request.flush(submitted);
        expect(await result).toEqual(submitted);
      });

      it.each([
        [403, 'Vehicle.Forbidden'],
        [404, VehicleAgreementErrorCodes.NotFound],
        [409, 'Vehicle.ConcurrentModification'],
        [422, VehicleAgreementErrorCodes.NotDraft],
        [422, VehicleAgreementErrorCodes.AlreadyEnded],
        [422, VehicleAgreementErrorCodes.Conflict],
        [422, 'Vehicle.PartyNotActive'],
        [422, 'Vehicle.Decommissioned'],
      ])('passes on %s %s and never sends it again', async (status, code) => {
        expect(
          await failWith(
            firstValueFrom(api.submitAgreement(VEHICLE, AGREEMENT)),
            `${one}/submit`,
            status,
            code,
          ),
        ).toMatchObject({ status, errorCode: code });
      });
    });

    describe('terminateAgreement', () => {
      const url = `${one}/terminate`;

      it('posts { reason } to …/{agreementId}/terminate and returns the 200 agreement', async () => {
        const terminated = aVehicleAgreement({
          id: AGREEMENT,
          status: 'TERMINATED',
          terminatedAt: '2026-12-12T09:00:00+00:00',
          terminationReason: 'Hết nhu cầu khai thác',
        });
        const result = firstValueFrom(
          api.terminateAgreement(VEHICLE, AGREEMENT, {
            reason: 'Hết nhu cầu khai thác',
          }),
        );
        const request = backend.expectOne(url);
        expect(request.request.method).toBe('POST');
        expect(request.request.body).toEqual({
          reason: 'Hết nhu cầu khai thác',
        });
        request.flush(terminated);
        expect(await result).toEqual(terminated);
      });

      it('sends {} without a reason (the API requires a body), and a null reason as given', () => {
        api.terminateAgreement(VEHICLE, AGREEMENT).subscribe();
        const bare = backend.expectOne(url);
        expect(bare.request.body).toEqual({});
        bare.flush(aVehicleAgreement({ status: 'TERMINATED' }));

        api
          .terminateAgreement(VEHICLE, AGREEMENT, { reason: null })
          .subscribe();
        const nulled = backend.expectOne(url);
        expect(nulled.request.body).toEqual({ reason: null });
        nulled.flush(aVehicleAgreement({ status: 'TERMINATED' }));
      });

      it('sends a reason as typed: the API checks its length', () => {
        const long = 'x'.repeat(VEHICLE_AGREEMENT_REASON_MAX_LENGTH + 1);
        api
          .terminateAgreement(VEHICLE, AGREEMENT, { reason: long })
          .subscribe({ error: () => null });
        const request = backend.expectOne(url);
        expect(request.request.body).toEqual({ reason: long });
        request.flush(
          { status: 422, errorCode: VehicleAgreementErrorCodes.ReasonInvalid },
          { status: 422, statusText: 'Unprocessable Entity' },
        );
      });

      it.each([
        [403, 'Vehicle.Forbidden'],
        [404, VehicleAgreementErrorCodes.NotFound],
        [404, 'Vehicle.NotFound'],
        [409, 'Vehicle.ConcurrentModification'],
        [422, VehicleAgreementErrorCodes.NotTerminable],
        [422, VehicleAgreementErrorCodes.ReasonInvalid],
        [422, 'Vehicle.PartyNotActive'],
        [422, 'Vehicle.Decommissioned'],
        [500, undefined],
      ])('passes on %s %s and never sends it again', async (status, code) => {
        expect(
          await failWith(
            firstValueFrom(api.terminateAgreement(VEHICLE, AGREEMENT)),
            url,
            status,
            code,
          ),
        ).toMatchObject({ status });
      });
    });

    describe('listMyAgreements', () => {
      it('gets /api/vehicle-operating-agreements with no parameters by default', async () => {
        const page = aPage([
          aVehicleAgreement({
            vehicleCode: 'VH-000001',
            licensePlate: '51C12345',
          }),
        ]);
        const result = firstValueFrom(api.listMyAgreements());
        const request = backend.expectOne(mine);
        expect(request.request.method).toBe('GET');
        expect(request.request.params.keys()).toEqual([]);
        request.flush(page);
        const answer = await result;
        expect(answer).toEqual(page);
        expect(answer.items[0]).toMatchObject({
          vehicleCode: 'VH-000001',
          licensePlate: '51C12345',
        });
      });

      it('sends role, status, page and pageSize with their backend names', () => {
        api
          .listMyAgreements({
            role: 'OPERATOR',
            status: 'ACTIVE',
            page: 3,
            pageSize: 10,
          })
          .subscribe();
        const { request, params } = pending(mine);
        expect(params).toEqual({
          role: ['OPERATOR'],
          status: ['ACTIVE'],
          page: ['3'],
          pageSize: ['10'],
        });
        request.flush(aPage([]));
      });

      it('leaves out what is not set', () => {
        api.listMyAgreements({ role: 'OWNER', status: undefined }).subscribe();
        const { request, params } = pending(mine);
        expect(params).toEqual({ role: ['OWNER'] });
        request.flush(aPage([]));
      });

      it.each([
        [`${mine}?role=DRIVER`, 'Agreement.RoleInvalid', { role: 'DRIVER' }],
        [`${mine}?status=X`, 'Agreement.StatusInvalid', { status: 'X' }],
        [`${mine}?pageSize=101`, 'Paging.Invalid', { pageSize: 101 }],
      ])('passes on 400 for %s', async (url, code, filter) => {
        expect(
          await failWith(
            firstValueFrom(
              api.listMyAgreements(filter as MyVehicleAgreementListQuery),
            ),
            url,
            400,
            code,
          ),
        ).toMatchObject({ status: 400, errorCode: code });
      });
    });

    it('encodes both ids as single path segments on every agreement route', () => {
      const enc = `${base}/api/vehicles/..%2Fx/operating-agreements`;
      const agr = `${enc}/a%2Fb`;
      const ignore = { error: () => null };
      api
        .createAgreement('../x', {
          agreementType: 'OWNER_OPERATED',
          startDate: '2026-12-15',
        })
        .subscribe(ignore);
      api.listAgreements('../x').subscribe(ignore);
      api.getAgreement('../x', 'a/b').subscribe(ignore);
      api.submitAgreement('../x', 'a/b').subscribe(ignore);
      api.terminateAgreement('../x', 'a/b').subscribe(ignore);
      for (const url of [enc, enc, agr, `${agr}/submit`, `${agr}/terminate`]) {
        backend
          .match(url)[0]
          ?.flush(null, { status: 404, statusText: 'Not Found' });
      }
      backend.expectNone(() => true);
    });
  });

  describe('errors', () => {
    async function failure(
      source: Promise<unknown>,
      url: string,
      status: number,
      body: object | null,
      headers: Record<string, string> = {},
    ): Promise<unknown> {
      backend
        .expectOne((r) => r.url === url)
        .flush(body, {
          status,
          statusText: 'Error',
          headers,
        });
      return source.catch((e: unknown) => e);
    }

    it('fails with the HTTP error: status, errorCode and traceId reach toApiError', async () => {
      const error = await failure(
        firstValueFrom(api.get(VEHICLE)),
        `${base}/api/vehicles/${VEHICLE}`,
        404,
        { status: 404, errorCode: 'Vehicle.NotFound', traceId: '00-abc-01' },
      );
      expect(error).toBeInstanceOf(HttpErrorResponse);
      expect(toApiError(error)).toEqual({
        status: 404,
        errorCode: 'Vehicle.NotFound',
        retryAfterSeconds: null,
        traceId: '00-abc-01',
      });
    });

    it('passes on a 400 list filter error with its code', async () => {
      const error = await failure(
        firstValueFrom(api.list({ status: 'ACTIVE', vehicleType: 'NOPE' })),
        `${base}/api/vehicles`,
        400,
        {
          status: 400,
          errorCode: 'Vehicle.VehicleTypeUnknown',
          traceId: '00-def-01',
        },
      );
      expect(toApiError(error)).toMatchObject({
        status: 400,
        errorCode: 'Vehicle.VehicleTypeUnknown',
        traceId: '00-def-01',
      });
    });

    it('passes on a 403 and a 429 with its Retry-After', async () => {
      const forbidden = await failure(
        firstValueFrom(api.get(VEHICLE)),
        `${base}/api/vehicles/${VEHICLE}`,
        403,
        { status: 403, errorCode: 'Vehicle.Forbidden' },
      );
      expect(toApiError(forbidden)).toMatchObject({
        status: 403,
        errorCode: 'Vehicle.Forbidden',
      });

      const limited = await failure(
        firstValueFrom(api.masterData()),
        `${base}/api/vehicle-types`,
        429,
        { status: 429 },
        { 'Retry-After': '7' },
      );
      expect(toApiError(limited)).toMatchObject({
        status: 429,
        retryAfterSeconds: 7,
      });
    });

    it('passes on a network failure as status 0 and never emits a value', async () => {
      const result = firstValueFrom(api.list(), { defaultValue: 'none' });
      backend
        .expectOne(`${base}/api/vehicles`)
        .error(new ProgressEvent('error'), { status: 0 });
      const error = await result.catch((e: unknown) => e);
      expect(error).toBeInstanceOf(HttpErrorResponse);
      expect(toApiError(error).status).toBe(0);
      expect(describeApiError(error)).toBeTruthy();
    });
  });
});
