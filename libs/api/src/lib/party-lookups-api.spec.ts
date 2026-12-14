import {
  HttpTestingController,
  provideHttpClientTesting,
  TestRequest,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import {
  OrganizationLookup,
  PartyLookupErrorCodes,
  UserLookup,
} from '@freight-platform/models';
import { aPage } from '@freight-platform/models/testing';
import { firstValueFrom } from 'rxjs';
import { toApiError } from './api-error';
import { PartyLookupsApi } from './party-lookups-api';
import { provideApi } from './provide-api';

const base = 'https://api.example.test';
const VEHICLE = '0193a8c0-0000-7000-8000-0000000000f1';
const users = `${base}/api/identity/user-lookup`;
const directory = `${base}/api/organization-directory`;

const found: UserLookup = {
  id: '0193a8c0-0000-7000-8000-0000000000a9',
  fullName: 'Nguyễn Văn An',
};
const abc: OrganizationLookup = {
  id: '0193a8c0-0000-7000-8000-0000000000c2',
  organizationCode: 'ABC-TRANS',
  organizationName: 'Vận tải ABC',
  organizationType: 'TRANSPORT_COMPANY',
};

describe('PartyLookupsApi', () => {
  let api: PartyLookupsApi;
  let backend: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideApi({ baseUrl: `${base}/` }),
        provideHttpClientTesting(),
      ],
    });
    api = TestBed.inject(PartyLookupsApi);
    backend = TestBed.inject(HttpTestingController);
  });

  afterEach(() => backend.verify());

  /** The one pending request to `url`, and its encoded query string. */
  function pending(url: string): { request: TestRequest; query: string } {
    const request = backend.expectOne((r) => r.url === url);
    return {
      request,
      query: request.request.urlWithParams.slice(url.length),
    };
  }

  async function failWith(
    source: Promise<unknown>,
    url: string,
    status: number,
    errorCode?: string,
  ) {
    pending(url).request.flush(
      { status, errorCode, traceId: 't-lookup' },
      { status, statusText: 'Error' },
    );
    const error = await source.catch((e: unknown) => e);
    // Never sent again by the service.
    backend.expectNone(() => true);
    return toApiError(error);
  }

  it('requests nothing until a result is subscribed', () => {
    api.lookupUser({ vehicleId: VEHICLE, email: 'a@example.com' });
    api.searchOrganizations({ vehicleId: VEHICLE, search: 'abc' });
    backend.expectNone(() => true);
  });

  describe('lookupUser', () => {
    it('gets one user by e-mail, always with the vehicle, and returns id and full name', async () => {
      const result = firstValueFrom(
        api.lookupUser({ vehicleId: VEHICLE, email: 'an.nguyen@example.com' }),
      );
      const { request, query } = pending(users);
      expect(request.request.method).toBe('GET');
      expect(request.request.params.keys()).toEqual(['vehicleId', 'email']);
      expect(query).toBe(`?vehicleId=${VEHICLE}&email=an.nguyen%40example.com`);
      request.flush(found);
      expect(await result).toEqual(found);
    });

    it('sends the + of an E.164 number as %2B, never as a bare + (read as a space)', () => {
      api
        .lookupUser({ vehicleId: VEHICLE, phoneNumber: '+84901234567' })
        .subscribe();
      const { request, query } = pending(users);
      expect(query).toBe(`?vehicleId=${VEHICLE}&phoneNumber=%2B84901234567`);
      expect(request.request.params.get('phoneNumber')).toBe('+84901234567');
      expect(request.request.params.has('email')).toBe(false);
      request.flush(found);
    });

    it.each([
      [400, PartyLookupErrorCodes.UserLookupIdentifierInvalid],
      [400, undefined],
      [403, 'Vehicle.Forbidden'],
      [404, PartyLookupErrorCodes.UserNotFound],
      [404, 'Vehicle.NotFound'],
      [422, 'Vehicle.PartyNotActive'],
      [429, undefined],
      [503, undefined],
    ])('passes on %s %s and never sends it again', async (status, code) => {
      const error = await failWith(
        firstValueFrom(
          api.lookupUser({ vehicleId: VEHICLE, email: 'x@example.com' }),
        ),
        users,
        status,
        code,
      );
      expect(error).toMatchObject({ status, traceId: 't-lookup' });
      if (code) {
        expect(error.errorCode).toBe(code);
      }
    });
  });

  describe('searchOrganizations', () => {
    it('searches with the vehicle and the text only, by default', async () => {
      const page = aPage([abc], 1, 20, 1);
      const result = firstValueFrom(
        api.searchOrganizations({ vehicleId: VEHICLE, search: 'abc' }),
      );
      const { request } = pending(directory);
      expect(request.request.method).toBe('GET');
      expect(request.request.params.keys()).toEqual(['vehicleId', 'search']);
      request.flush(page);
      expect(await result).toEqual(page);
    });

    it('sends type, page and pageSize with their API names', () => {
      api
        .searchOrganizations({
          vehicleId: VEHICLE,
          search: 'Vận tải',
          type: 'TRANSPORT_COMPANY',
          page: 2,
          pageSize: 20,
        })
        .subscribe();
      const { request, query } = pending(directory);
      expect(query).toBe(
        `?vehicleId=${VEHICLE}&search=V%E1%BA%ADn%20t%E1%BA%A3i&type=TRANSPORT_COMPANY&page=2&pageSize=20`,
      );
      request.flush(aPage([], 2, 20, 0));
    });

    it('encodes reserved characters of the search text as text', () => {
      api
        .searchOrganizations({ vehicleId: VEHICLE, search: 'A&B+C=D' })
        .subscribe();
      const { request, query } = pending(directory);
      expect(query).toBe(`?vehicleId=${VEHICLE}&search=A%26B%2BC%3DD`);
      expect(request.request.params.get('search')).toBe('A&B+C=D');
      request.flush(aPage([]));
    });

    it.each([
      [400, PartyLookupErrorCodes.DirectorySearchInvalid],
      [400, PartyLookupErrorCodes.OrganizationTypeInvalid],
      [400, PartyLookupErrorCodes.PagingInvalid],
      [403, 'Vehicle.Forbidden'],
      [404, 'Vehicle.NotFound'],
      [422, 'Vehicle.PartyNotActive'],
      [429, undefined],
    ])('passes on %s %s and never sends it again', async (status, code) => {
      const error = await failWith(
        firstValueFrom(
          api.searchOrganizations({ vehicleId: VEHICLE, search: 'abc' }),
        ),
        directory,
        status,
        code,
      );
      expect(error).toMatchObject({ status });
    });
  });
});
