import { expect, test, type Page } from '@playwright/test';
import {
  anOrganization,
  aUser,
  aVehicleSummary,
} from '@freight-platform/models/testing';
import { FakeApi, signIn } from './support/fake-api';

/*
 * The fake party lookups the operator picker will use
 * (`GET /api/identity/user-lookup`, `GET /api/organization-directory`).
 * No page hosts the picker until Create Agreement exists, so these call the
 * fake directly, from the page (its route handler answers), with an access
 * token it issued, to pin its answers to the backend's. The picker itself is
 * covered by its component tests.
 */

const user = aUser();
const managed = aVehicleSummary({
  id: '0193a8c0-0000-7000-8000-00000000b001',
  vehicleCode: 'VH-0000000000B1',
  licensePlate: '51C11111',
  relation: 'MANAGER',
});
const operated = aVehicleSummary({
  id: '0193a8c0-0000-7000-8000-00000000b002',
  vehicleCode: 'VH-0000000000B2',
  licensePlate: '51C22222',
  relation: 'OPERATOR',
});
const readOnly = aVehicleSummary({
  id: '0193a8c0-0000-7000-8000-00000000b003',
  vehicleCode: 'VH-0000000000B3',
  licensePlate: '51C33333',
  relation: 'MANAGER',
});
const inactive = aVehicleSummary({
  id: '0193a8c0-0000-7000-8000-00000000b004',
  vehicleCode: 'VH-0000000000B4',
  licensePlate: '51C44444',
  relation: 'MANAGER',
});
const UNKNOWN_VEHICLE = '0193a8c0-0000-7000-8000-00000000bfff';

const binh = {
  id: '0193a8c0-0000-7000-8000-0000000000a9',
  fullName: 'Trần Thị Bình',
  email: 'binh.tran@example.test',
  phoneNumber: '+84901234567',
  status: 'ACTIVE' as const,
};
const suspended = {
  id: '0193a8c0-0000-7000-8000-0000000000aa',
  fullName: 'Lê Văn Cường',
  email: 'cuong@example.test',
  phoneNumber: '+84907654321',
  status: 'SUSPENDED' as const,
};

const org = (
  n: number,
  code: string,
  name: string,
  type: 'SHIPPER' | 'TRANSPORT_COMPANY' | 'WAREHOUSE_OPERATOR' | 'OTHER',
  status: 'ACTIVE' | 'SUSPENDED' | 'CLOSED' = 'ACTIVE',
) => ({
  id: `0193a8c0-0000-7000-8000-0000000c${String(n).padStart(4, '0')}`,
  organizationCode: code,
  organizationName: name,
  organizationType: type,
  status,
});
const abcTrans = org(1, 'ABC-TRANS', 'Vận tải ABC', 'TRANSPORT_COMPANY');
const abcKho = org(2, 'ABC-KHO', 'Kho bãi ABC', 'WAREHOUSE_OPERATOR');
const xyzShip = org(3, 'XYZ', 'Chủ hàng Xyz và ABC', 'SHIPPER');
const abcClosed = org(4, 'ABC-OLD', 'ABC cũ', 'OTHER', 'CLOSED');
const abcSuspended = org(5, 'ABC-SUS', 'ABC tạm ngưng', 'OTHER', 'SUSPENDED');
const other = org(6, 'DEF', 'Công ty Def', 'OTHER');

interface Answer {
  status: number;
  errorCode: string | null;
  errors: string[] | null;
  body: unknown;
}

async function signedIn(
  page: Page,
  setup: (api: FakeApi) => void = () => undefined,
) {
  const api = new FakeApi(user, [anOrganization()]);
  api.vehiclesByUser[user.id] = [managed, operated, readOnly, inactive];
  api.vehiclePermissions[user.id] = {
    // A managing party without AGREEMENT.MANAGE.
    [readOnly.id]: ['VEHICLES.VEHICLE.READ', 'VEHICLES.AGREEMENT.READ'],
  };
  api.inactiveManagerVehicles.push(inactive.id);
  api.lookupUsers.push(binh, suspended);
  api.directoryOrganizations.push(
    abcTrans,
    abcKho,
    xyzShip,
    abcClosed,
    abcSuspended,
    other,
  );
  setup(api);
  await api.install(page);
  await signIn(page, '/login?returnUrl=%2Fvehicles');
  // Signed in: on the vehicle list, with an access token issued.
  await expect(page).toHaveURL(/\/vehicles$/);
  await expect.poll(() => api.issuedTokens.length).toBeGreaterThan(0);
  const token = api.issuedTokens.at(-2) ?? '';
  /** GETs `path` with a raw (already encoded) query string. */
  const get = (path: string, query: string, auth = `Bearer ${token}`) =>
    page.evaluate(
      async ({ url, auth }): Promise<Answer> => {
        const response = await fetch(url, {
          headers: auth ? { Authorization: auth } : {},
        });
        const text = await response.text();
        const json = text ? JSON.parse(text) : null;
        return {
          status: response.status,
          errorCode: json?.errorCode ?? null,
          errors: json?.errors ? Object.keys(json.errors) : null,
          body: json,
        };
      },
      { url: `${path}?${query}`, auth },
    );
  return {
    api,
    users: (query: string, auth?: string) =>
      get('/api/identity/user-lookup', query, auth),
    directory: (query: string, auth?: string) =>
      get('/api/organization-directory', query, auth),
  };
}

const v = (vehicle: { id: string } | string) =>
  `vehicleId=${typeof vehicle === 'string' ? vehicle : vehicle.id}`;

test.describe('fake API: user lookup', () => {
  test('finds one active user by exact e-mail (any case) or E.164 phone, with id and name only', async ({
    page,
  }) => {
    const { api, users } = await signedIn(page);
    const byEmail = await users(
      `${v(managed)}&email=%20Binh.Tran%40Example.TEST%20`,
    );
    expect(byEmail).toMatchObject({
      status: 200,
      body: { id: binh.id, fullName: binh.fullName },
    });
    expect(Object.keys(byEmail.body as object)).toEqual(['id', 'fullName']);

    const byPhone = await users(`${v(managed)}&phoneNumber=%2B84901234567`);
    expect(byPhone).toMatchObject({ status: 200, body: { id: binh.id } });
    // `00` and separators are normalized like PhoneNumber.TryCreate.
    const byLocalFormat = await users(
      `${v(managed)}&phoneNumber=0084%20901-234.567`,
    );
    expect(byLocalFormat).toMatchObject({ status: 200, body: { id: binh.id } });
    // A bare `+` reaches the API as a space: not an E.164 number.
    const unencoded = await users(`${v(managed)}&phoneNumber=+84901234567`);
    expect(unencoded).toMatchObject({
      status: 400,
      errorCode: 'User.LookupIdentifierInvalid',
    });

    expect(api.userLookupQueries[1]).toBe(
      `?${v(managed)}&phoneNumber=%2B84901234567`,
    );
  });

  test('an unknown and a suspended account get the same 404', async ({
    page,
  }) => {
    const { users } = await signedIn(page);
    const unknown = await users(`${v(managed)}&email=nobody%40example.test`);
    const byEmail = await users(`${v(managed)}&email=cuong%40example.test`);
    const byPhone = await users(`${v(managed)}&phoneNumber=%2B84907654321`);
    for (const answer of [unknown, byEmail, byPhone]) {
      expect(answer).toMatchObject({ status: 404, errorCode: 'User.NotFound' });
    }
    // No name search.
    expect(await users(`${v(managed)}&email=Tr%E1%BA%A7n`)).toMatchObject({
      status: 400,
      errorCode: 'User.LookupIdentifierInvalid',
    });
  });

  test('refuses invalid identifiers after the context, like LookupUserHandler', async ({
    page,
  }) => {
    const { users } = await signedIn(page);
    for (const query of [
      'phoneNumber=0901234567',
      'phoneNumber=%2B0901234567',
      'phoneNumber=%2B84',
      'email=binh%40localhost',
      'email=binh%20tran%40example.test',
    ]) {
      expect(await users(`${v(managed)}&${query}`), query).toMatchObject({
        status: 400,
        errorCode: 'User.LookupIdentifierInvalid',
      });
    }
  });

  test('authorizes the vehicle context first: 404, 403, 422', async ({
    page,
  }) => {
    const { users } = await signedIn(page);
    // An invalid identifier does not hide the context's answer.
    const bad = 'phoneNumber=0901';
    expect(await users(`${v(UNKNOWN_VEHICLE)}&${bad}`)).toMatchObject({
      status: 404,
      errorCode: 'Vehicle.NotFound',
    });
    expect(await users(`${v(operated)}&${bad}`)).toMatchObject({
      status: 403,
      errorCode: 'Vehicle.Forbidden',
    });
    expect(await users(`${v(readOnly)}&${bad}`)).toMatchObject({
      status: 403,
      errorCode: 'Vehicle.Forbidden',
    });
    expect(await users(`${v(inactive)}&${bad}`)).toMatchObject({
      status: 422,
      errorCode: 'Vehicle.PartyNotActive',
    });
  });

  test('model validation and 401 come before everything else', async ({
    page,
  }) => {
    const { users } = await signedIn(page);
    expect((await users(`${v(UNKNOWN_VEHICLE)}&email=x`, '')).status).toBe(401);
    expect(await users(`${v(UNKNOWN_VEHICLE)}`)).toMatchObject({
      status: 400,
      errorCode: null,
      errors: ['Email', 'PhoneNumber'],
    });
    expect(
      await users(
        `${v(UNKNOWN_VEHICLE)}&email=a%40b.c&phoneNumber=%2B84901234567`,
      ),
    ).toMatchObject({ status: 400, errorCode: null });
    expect(await users('email=a%40b.c')).toMatchObject({
      status: 400,
      errors: ['VehicleId', 'OrganizationId'],
    });
    expect(await users('vehicleId=not-a-guid&email=a%40b.c')).toMatchObject({
      status: 400,
      errors: ['vehicleId'],
    });
    expect(
      await users(`${v(UNKNOWN_VEHICLE)}&email=${'a'.repeat(250)}%40b.cd`),
    ).toMatchObject({ status: 400, errors: ['Email'] });
  });

  test('a queued failure comes only after every check', async ({ page }) => {
    const { api, users } = await signedIn(page, (a) => {
      a.userLookupFailures.push({ status: 503 });
    });
    expect(
      await users(`${v(operated)}&email=binh.tran%40example.test`),
    ).toMatchObject({
      status: 403,
    });
    expect(
      await users(`${v(managed)}&email=nobody%40example.test`),
    ).toMatchObject({
      status: 404,
      errorCode: 'User.NotFound',
    });
    expect(api.userLookupFailures).toHaveLength(1);
    expect(
      (await users(`${v(managed)}&email=binh.tran%40example.test`)).status,
    ).toBe(503);
    expect(
      (await users(`${v(managed)}&email=binh.tran%40example.test`)).status,
    ).toBe(200);
  });
});

test.describe('fake API: organization directory', () => {
  const names = (answer: Answer) =>
    (answer.body as { items: { organizationName: string }[] }).items.map(
      (o) => o.organizationName,
    );

  test('finds active organizations by code prefix or name, by name, with four fields', async ({
    page,
  }) => {
    const { directory } = await signedIn(page);
    const abc = await directory(`${v(managed)}&search=%20abc%20`);
    expect(abc.status).toBe(200);
    // Code prefix ABC-… and the name containing "ABC"; never CLOSED or SUSPENDED.
    expect(names(abc)).toEqual([
      'Chủ hàng Xyz và ABC',
      'Kho bãi ABC',
      'Vận tải ABC',
    ]);
    expect(abc.body).toMatchObject({
      page: 1,
      pageSize: 20,
      totalCount: 3,
      totalPages: 1,
    });
    const [first] = (abc.body as { items: object[] }).items;
    expect(Object.keys(first)).toEqual([
      'id',
      'organizationCode',
      'organizationName',
      'organizationType',
    ]);

    // Code: a prefix only; name: anywhere.
    expect(names(await directory(`${v(managed)}&search=TRANS`))).toEqual([]);
    expect(names(await directory(`${v(managed)}&search=xy`))).toEqual([
      'Chủ hàng Xyz và ABC',
    ]);
    expect(
      names(await directory(`${v(managed)}&search=c%C3%B4ng%20ty`)),
    ).toEqual(['Công ty Def']);
  });

  test('filters by any organization type, in any case', async ({ page }) => {
    const { directory } = await signedIn(page);
    for (const [type, expected] of [
      ['TRANSPORT_COMPANY', ['Vận tải ABC']],
      ['%20warehouse_operator%20', ['Kho bãi ABC']],
      ['SHIPPER', ['Chủ hàng Xyz và ABC']],
      ['OTHER', []],
    ] as const) {
      expect(
        names(await directory(`${v(managed)}&search=abc&type=${type}`)),
        type,
      ).toEqual(expected);
    }
    expect(
      await directory(`${v(managed)}&search=abc&type=CARRIER`),
    ).toMatchObject({
      status: 400,
      errorCode: 'Organization.TypeInvalid',
    });
  });

  test('pages of at most 20', async ({ page }) => {
    const { directory } = await signedIn(page, (api) => {
      for (let n = 10; n < 35; n++) {
        api.directoryOrganizations.push(
          org(n, `PAGE-${n}`, `Đội xe ${n}`, 'TRANSPORT_COMPANY'),
        );
      }
    });
    const first = await directory(`${v(managed)}&search=page`);
    expect(first.body).toMatchObject({
      page: 1,
      pageSize: 20,
      totalCount: 25,
      totalPages: 2,
    });
    expect(names(first)).toHaveLength(20);
    const second = await directory(
      `${v(managed)}&search=page&page=2&pageSize=20`,
    );
    expect(names(second)).toEqual([
      'Đội xe 30',
      'Đội xe 31',
      'Đội xe 32',
      'Đội xe 33',
      'Đội xe 34',
    ]);
    for (const paging of [
      'pageSize=21',
      'pageSize=0',
      'page=0',
      'page=100001',
    ]) {
      expect(
        await directory(`${v(managed)}&search=page&${paging}`),
        paging,
      ).toMatchObject({
        status: 400,
        errorCode: 'Paging.Invalid',
      });
    }
  });

  test('answers in the controller’s order', async ({ page }) => {
    const { api, directory } = await signedIn(page, (a) => {
      a.directoryFailures.push({ status: 503 });
    });
    expect((await directory(`${v(managed)}&search=abc`, '')).status).toBe(401);
    // Model validation: no or a bad vehicleId, a page that is no Int32.
    expect(await directory('search=x')).toMatchObject({
      status: 400,
      errors: ['VehicleId'],
    });
    expect(
      await directory(`${v(UNKNOWN_VEHICLE)}&search=x&page=one`),
    ).toMatchObject({
      status: 400,
      errors: ['page'],
    });
    // The context before the search text, type and paging.
    const bad = 'search=x&type=CARRIER&pageSize=99';
    expect(await directory(`${v(UNKNOWN_VEHICLE)}&${bad}`)).toMatchObject({
      status: 404,
      errorCode: 'Vehicle.NotFound',
    });
    expect(await directory(`${v(operated)}&${bad}`)).toMatchObject({
      status: 403,
      errorCode: 'Vehicle.Forbidden',
    });
    expect(await directory(`${v(readOnly)}&${bad}`)).toMatchObject({
      status: 403,
    });
    expect(await directory(`${v(inactive)}&${bad}`)).toMatchObject({
      status: 422,
      errorCode: 'Vehicle.PartyNotActive',
    });
    // Then search, type, paging.
    expect(await directory(`${v(managed)}&${bad}`)).toMatchObject({
      status: 400,
      errorCode: 'OrganizationDirectory.SearchInvalid',
    });
    expect(
      await directory(`${v(managed)}&search=${'x'.repeat(101)}`),
    ).toMatchObject({
      errorCode: 'OrganizationDirectory.SearchInvalid',
    });
    expect(
      await directory(`${v(managed)}&search=ab&type=CARRIER&pageSize=99`),
    ).toMatchObject({
      errorCode: 'Organization.TypeInvalid',
    });
    expect(
      await directory(`${v(managed)}&search=ab&pageSize=99`),
    ).toMatchObject({
      errorCode: 'Paging.Invalid',
    });
    // Only then the queued failure.
    expect(api.directoryFailures).toHaveLength(1);
    expect((await directory(`${v(managed)}&search=abc`)).status).toBe(503);
    expect((await directory(`${v(managed)}&search=abc`)).status).toBe(200);
    expect(api.directoryQueries.at(-1)).toBe(`?${v(managed)}&search=abc`);
  });
});
