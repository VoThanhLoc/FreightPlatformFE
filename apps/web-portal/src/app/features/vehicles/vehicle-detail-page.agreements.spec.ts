import { HttpRequest } from '@angular/common/http';
import {
  HttpTestingController,
  TestRequest,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import {
  provideAuthTesting,
  signInForTest,
} from '@freight-platform/auth/testing';
import { Vehicle, VehiclePermissions } from '@freight-platform/models';
import {
  aPage,
  aUser,
  aVehicle,
  aVehicleAgreement,
  MANAGER_VEHICLE_PERMISSIONS,
  READ_VEHICLE_PERMISSIONS,
  someVehicleMasterData,
} from '@freight-platform/models/testing';
import { VehicleDetailPage } from './vehicle-detail-page';

const ID = '0193a8c0-0000-7000-8000-0000000000f1';
const AGREEMENT = '0193a8c0-0000-7000-8000-0000000000e1';

const managed = aVehicle({ id: ID, licensePlate: '51C12345' });
const lease = aVehicleAgreement({
  id: AGREEMENT,
  vehicleId: ID,
  status: 'ACTIVE',
  canTerminate: true,
});

const isDetail = (request: HttpRequest<unknown>) =>
  request.url === `/api/vehicles/${ID}`;
const isMasterData = (request: HttpRequest<unknown>) =>
  request.url === '/api/vehicle-types';
const isOwnership = (request: HttpRequest<unknown>) =>
  request.url.includes('/ownerships');
const isAgreements = (request: HttpRequest<unknown>) =>
  request.url === `/api/vehicles/${ID}/operating-agreements`;

describe('VehicleDetailPage: operating agreements tab', () => {
  let harness: RouterTestingHarness;
  let backend: HttpTestingController;

  beforeEach(async () => {
    localStorage.clear();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: 'vehicles', children: [] },
          { path: 'vehicles/:vehicleId', component: VehicleDetailPage },
          { path: 'vehicles/:vehicleId/edit', children: [] },
          {
            path: 'vehicles/:vehicleId/agreements/:agreementId',
            children: [],
          },
          { path: 'login', children: [] },
        ]),
        provideAuthTesting(),
      ],
    });
    backend = TestBed.inject(HttpTestingController);
    harness = await RouterTestingHarness.create();
  });

  afterEach(() => {
    // The ownership panel reads on its own (its spec covers those requests).
    backend.match(isOwnership);
    backend.verify();
  });

  const el = () => harness.routeNativeElement as HTMLElement;
  const router = () => TestBed.inject(Router);
  const squash = (value: string | null | undefined) =>
    (value ?? '').replace(/\s+/g, ' ').trim();
  const tabs = () =>
    Array.from(el().querySelectorAll<HTMLAnchorElement>('nav.tabs a.tab'));
  const tab = (name: 'overview' | 'agreements') =>
    el().querySelector<HTMLAnchorElement>(`a.tab[data-tab="${name}"]`);
  const panel = () => el().querySelector('fp-vehicle-agreements-panel');
  const overview = () => el().querySelector<HTMLElement>('.overview');

  async function settle() {
    for (let i = 0; i < 3; i++) {
      await new Promise((resolve) => setTimeout(resolve));
      harness.detectChanges();
      await harness.fixture.whenStable();
    }
  }

  async function pending(
    matches: (request: HttpRequest<unknown>) => boolean,
    what: string,
  ): Promise<TestRequest> {
    for (let tick = 0; tick < 50; tick++) {
      const [request, ...others] = backend.match(matches);
      if (request) {
        expect(others).toHaveLength(0);
        return request;
      }
      await new Promise((resolve) => setTimeout(resolve));
    }
    throw new Error(`${what} was not requested.`);
  }

  const params = (request: TestRequest) =>
    Object.fromEntries(
      request.request.params
        .keys()
        .map((key) => [key, request.request.params.get(key)]),
    );

  /** Opens `url` with the vehicle (and the master data) answered. */
  async function openLoaded(
    vehicle: Vehicle = managed,
    url = `/vehicles/${ID}`,
    state?: Record<string, unknown>,
  ) {
    await signInForTest(aUser());
    if (state) {
      await harness.navigateByUrl('/vehicles');
      await router().navigateByUrl(url, { state });
    } else {
      await harness.navigateByUrl(url);
    }
    await settle();
    (await pending(isMasterData, 'The master data')).flush(
      someVehicleMasterData(),
    );
    (await pending(isDetail, 'The vehicle')).flush(vehicle);
    await settle();
  }

  describe('visibility', () => {
    it('offers the tab when the vehicle answer grants AGREEMENT.READ, without reading agreements yet', async () => {
      await openLoaded();

      expect(tabs().map((t) => squash(t.textContent))).toEqual([
        'Thông tin',
        'Hợp đồng khai thác',
      ]);
      expect(tab('overview')?.getAttribute('aria-current')).toBe('page');
      expect(tab('agreements')?.hasAttribute('aria-current')).toBe(false);
      expect(tab('agreements')?.getAttribute('href')).toBe(
        `/vehicles/${ID}?tab=agreements`,
      );
      expect(panel()).toBeNull();
      expect(backend.match(isAgreements)).toHaveLength(0);
    });

    it('offers no tab without AGREEMENT.READ, whatever the relation, and reads nothing', async () => {
      await openLoaded(
        aVehicle({
          ...managed,
          relation: 'MANAGER',
          permissions: MANAGER_VEHICLE_PERMISSIONS.filter(
            (p) => p !== VehiclePermissions.AgreementRead,
          ),
        }),
        `/vehicles/${ID}?tab=agreements`,
      );

      expect(tabs()).toHaveLength(0);
      expect(panel()).toBeNull();
      // The overview is shown instead, not hidden.
      expect(overview()?.hidden).toBe(false);
      expect(backend.match(isAgreements)).toHaveLength(0);
    });

    it('offers the tab to an operator answer that grants it: from the permission, not the relation', async () => {
      await openLoaded(
        aVehicle({
          ...managed,
          relation: 'OPERATOR',
          permissions: READ_VEHICLE_PERMISSIONS,
        }),
        `/vehicles/${ID}?tab=agreements`,
      );
      expect(tab('agreements')?.getAttribute('aria-current')).toBe('page');
      (await pending(isAgreements, 'The agreements')).flush(aPage([lease]));
      await settle();
      expect(el().querySelectorAll('.record')).toHaveLength(1);
    });

    it('drops the tab when a reloaded answer no longer grants it', async () => {
      await openLoaded(managed, `/vehicles/${ID}?tab=agreements`);
      (await pending(isAgreements, 'The agreements')).flush(aPage([lease]));
      await settle();
      expect(panel()).not.toBeNull();

      // Another user: the vehicle is read again, without the permission.
      await signInForTest(
        aUser({ id: '0193a8c0-0000-7000-8000-0000000000a7' }),
      );
      await settle();
      // The panel goes with the previous answer: a read it may have started
      // for the next user is cancelled with it, never answered.
      expect(panel()).toBeNull();
      expect(backend.match(isAgreements).every((r) => r.cancelled)).toBe(true);
      (await pending(isMasterData, 'The master data')).flush(
        someVehicleMasterData(),
      );
      (await pending(isDetail, 'The vehicle')).flush(
        aVehicle({ ...managed, permissions: [VehiclePermissions.VehicleRead] }),
      );
      await settle();
      expect(panel()).toBeNull();
      expect(tabs()).toHaveLength(0);
      expect(el().textContent).not.toContain('Đang hiệu lực');
      expect(backend.match(isAgreements)).toHaveLength(0);
    });
  });

  describe('the tab', () => {
    it('opens from its link and keeps the overview, hidden, in place', async () => {
      await openLoaded();
      tab('agreements')?.click();
      await settle();

      expect(router().url).toBe(`/vehicles/${ID}?tab=agreements`);
      expect(tab('agreements')?.getAttribute('aria-current')).toBe('page');
      expect(panel()).not.toBeNull();
      // Hidden, not removed: an ownership change under way keeps its state.
      expect(overview()?.hidden).toBe(true);
      expect(
        overview()?.querySelector('fp-vehicle-ownership-panel'),
      ).not.toBeNull();
      const request = await pending(isAgreements, 'The agreements');
      expect(params(request)).toEqual({});
      request.flush(aPage([lease]));
      await settle();

      tab('overview')?.click();
      await settle();
      expect(router().url).toBe(`/vehicles/${ID}`);
      expect(panel()).toBeNull();
      expect(overview()?.hidden).toBe(false);
    });

    it('reads the list the URL asks for', async () => {
      await openLoaded(
        managed,
        `/vehicles/${ID}?tab=agreements&agreementStatus=expired&agreementPage=2`,
      );
      const request = await pending(isAgreements, 'The agreements');
      expect(params(request)).toEqual({ status: 'EXPIRED', page: '2' });
      request.flush(aPage([], 2, 20, 21));
      await settle();
      expect(
        el().querySelector<HTMLSelectElement>('#fp-agreement-status')?.value,
      ).toBe('EXPIRED');
    });

    it('keeps another status in the URL, from its first page, with the vehicle list to go back to', async () => {
      await openLoaded(
        managed,
        `/vehicles/${ID}?tab=agreements&agreementPage=3`,
        {
          vehicleListQuery: { status: 'ACTIVE' },
        },
      );
      (await pending(isAgreements, 'The agreements')).flush(
        aPage([lease], 3, 20, 60),
      );
      await settle();

      const select = el().querySelector<HTMLSelectElement>(
        '#fp-agreement-status',
      );
      expect(select).not.toBeNull();
      if (select) {
        select.value = 'ACTIVE';
        select.dispatchEvent(new Event('change'));
      }
      await settle();

      expect(router().url).toBe(
        `/vehicles/${ID}?tab=agreements&agreementStatus=ACTIVE`,
      );
      expect(
        router().lastSuccessfulNavigation()?.extras.state?.['vehicleListQuery'],
      ).toEqual({ status: 'ACTIVE' });
      // Only the list is read again: not the vehicle.
      expect(backend.match(isDetail)).toHaveLength(0);
      const request = await pending(isAgreements, 'The agreements');
      expect(params(request)).toEqual({ status: 'ACTIVE' });
      request.flush(aPage([lease]));
      await settle();
    });

    it('keeps another page in the URL', async () => {
      await openLoaded(managed, `/vehicles/${ID}?tab=agreements`);
      (await pending(isAgreements, 'The agreements')).flush(
        aPage([lease], 1, 20, 45),
      );
      await settle();
      Array.from(el().querySelectorAll('button'))
        .find((b) => squash(b.textContent) === 'Trang sau')
        ?.click();
      await settle();
      expect(router().url).toBe(
        `/vehicles/${ID}?tab=agreements&agreementPage=2`,
      );
      const request = await pending(isAgreements, 'The agreements');
      expect(params(request)).toEqual({ page: '2' });
      request.flush(aPage([lease], 2, 20, 45));
      await settle();
    });

    it('links an agreement to its page, carrying both lists to come back to', async () => {
      await openLoaded(
        managed,
        `/vehicles/${ID}?tab=agreements&agreementStatus=ACTIVE`,
        { vehicleListQuery: { status: 'INACTIVE' } },
      );
      (await pending(isAgreements, 'The agreements')).flush(aPage([lease]));
      await settle();

      const link = el().querySelector<HTMLAnchorElement>('.record a.open');
      expect(link?.getAttribute('href')).toBe(
        `/vehicles/${ID}/agreements/${AGREEMENT}`,
      );
      link?.click();
      await settle();
      expect(router().url).toBe(`/vehicles/${ID}/agreements/${AGREEMENT}`);
      expect(router().lastSuccessfulNavigation()?.extras.state).toEqual({
        vehicleListQuery: { status: 'INACTIVE' },
        vehicleAgreementQuery: {
          tab: 'agreements',
          agreementStatus: 'ACTIVE',
        },
      });
    });
  });

  describe('creating an agreement', () => {
    const verified = { ...managed, ownershipStatus: 'VERIFIED' as const };
    const createLink = () =>
      el().querySelector<HTMLAnchorElement>('a.create-agreement');

    async function openTab(vehicle: Vehicle) {
      await openLoaded(vehicle, `/vehicles/${ID}?tab=agreements`);
      (await pending(isAgreements, 'The agreements')).flush(aPage([lease]));
      await settle();
    }

    it('is offered on the tab when the answer grants AGREEMENT.MANAGE for a verified, live vehicle', async () => {
      await openTab(verified);
      expect(squash(createLink()?.textContent)).toBe('Tạo hợp đồng khai thác');
      createLink()?.click();
      await settle();
      expect(router().url).toBe(`/vehicles/${ID}/agreements/new`);
      expect(
        router().lastSuccessfulNavigation()?.extras.state?.[
          'vehicleAgreementQuery'
        ],
      ).toEqual({ tab: 'agreements' });
    });

    it.each<[string, Vehicle]>([
      [
        'read permissions only, even as the managing party',
        {
          ...verified,
          relation: 'MANAGER',
          permissions: READ_VEHICLE_PERMISSIONS,
        },
      ],
      [
        'everything but AGREEMENT.MANAGE',
        {
          ...verified,
          permissions: MANAGER_VEHICLE_PERMISSIONS.filter(
            (code) => code !== VehiclePermissions.AgreementManage,
          ),
        },
      ],
      ['an ownership not verified yet', managed],
      ['a decommissioned vehicle', { ...verified, status: 'DECOMMISSIONED' }],
    ])('is not offered with %s', async (_, vehicle) => {
      await openTab(vehicle);
      expect(panel()).not.toBeNull();
      expect(createLink()).toBeNull();
    });
  });
});
