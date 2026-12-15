import { HttpRequest } from '@angular/common/http';
import { HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Title } from '@angular/platform-browser';
import {
  provideRouter,
  Router,
  withComponentInputBinding,
} from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import {
  provideAuthTesting,
  respondTo,
  respondToLogout,
  respondWithOrganizations,
  signInForTest,
} from '@freight-platform/auth/testing';
import {
  aMember,
  aMembership,
  aPage,
  anOrganization,
  aUser,
  aVehicle,
  aVehicleAgreement,
  aVehicleSummary,
  someTokens,
  someVehicleMasterData,
  theDefaultOrganizationRoles,
} from '@freight-platform/models/testing';
import { AuthSession, SessionHint } from '@freight-platform/auth';
import { provideAppTitle } from '@freight-platform/ui';
import { appRoutes } from './app.routes';
import { PORTAL_NAVIGATION } from './layout/navigation';

const APP_TITLE = 'FreightPlatform Portal';
const navItems = PORTAL_NAVIGATION.flatMap((section) => section.items);
// Pages that are still placeholders (Organizations, Vehicles and the vehicle
// agreements have their own tests below).
const placeholderItems = navItems.filter(
  (item) =>
    item.route !== '/organizations' &&
    item.route !== '/vehicles' &&
    item.route !== '/vehicle-agreements',
);
const acme = anOrganization({
  id: 'org-acme',
  organizationName: 'Acme Logistics',
});
const globex = anOrganization({
  id: 'org-globex',
  organizationName: 'Globex Freight',
});

describe('Portal routing', () => {
  let harness: RouterTestingHarness;
  let router: Router;

  beforeEach(async () => {
    localStorage.clear();
    sessionStorage.clear();
    TestBed.configureTestingModule({
      providers: [
        provideRouter(appRoutes, withComponentInputBinding()),
        provideAppTitle(APP_TITLE),
        provideAuthTesting(),
      ],
    });
    harness = await RouterTestingHarness.create();
    router = TestBed.inject(Router);
  });

  afterEach(() => TestBed.inject(HttpTestingController).verify());

  const page = () => harness.routeNativeElement as HTMLElement;
  const text = (selector: string) =>
    page().querySelector(selector)?.textContent?.trim();

  /** Signs in and loads the shell, answering the memberships request. */
  async function signInAndOpen(url: string, organizations = [acme]) {
    await signInForTest(aUser());
    const navigation = harness.navigateByUrl(url);
    await respondWithOrganizations(organizations);
    await navigation;
    await harness.fixture.whenStable();
  }

  describe('signed out', () => {
    it('sends protected pages to the login page with a return URL', async () => {
      await harness.navigateByUrl('/vehicles');

      expect(router.url).toBe('/login?returnUrl=%2Fvehicles');
      expect(page().querySelector('fp-ui-login-panel')).not.toBeNull();
      expect(TestBed.inject(Title).getTitle()).toBe(`Sign in | ${APP_TITLE}`);
    });

    it('protects unknown URLs too', async () => {
      await harness.navigateByUrl('/does/not/exist');

      expect(router.url).toMatch(/^\/login\?returnUrl=/);
    });

    it('signs in from the login page and returns to the requested page', async () => {
      await harness.navigateByUrl('/login?returnUrl=%2Fshipments');
      const el = page();
      const type = (id: string, value: string) => {
        const input = el.querySelector<HTMLInputElement>(
          `#${id}`,
        ) as HTMLInputElement;
        input.value = value;
        input.dispatchEvent(new Event('input'));
      };
      type('fp-login-identifier', 'dispatcher@example.test');
      type('fp-login-password', 'Correct-horse-42');
      el.querySelector<HTMLButtonElement>('button[type="submit"]')?.click();

      await respondTo('/api/auth/login', someTokens(aUser()));
      await respondWithOrganizations([acme]);
      await harness.fixture.whenStable();

      expect(router.url).toBe('/shipments');
      expect(text('main h1')).toBe('Shipments');
    });

    it('shows a failed sign-in without leaving the login page', async () => {
      await harness.navigateByUrl('/login');
      const el = page();
      for (const [id, value] of [
        ['fp-login-identifier', 'x@example.test'],
        ['fp-login-password', 'wrong-pass-1'],
      ]) {
        const input = el.querySelector<HTMLInputElement>(
          `#${id}`,
        ) as HTMLInputElement;
        input.value = value;
        input.dispatchEvent(new Event('input'));
      }
      el.querySelector<HTMLButtonElement>('button[type="submit"]')?.click();
      await respondTo(
        '/api/auth/login',
        { status: 401, errorCode: 'Auth.InvalidCredentials' },
        { status: 401, statusText: 'Unauthorized' },
      );
      await new Promise((resolve) => setTimeout(resolve));
      await harness.fixture.whenStable();

      expect(router.url).toBe('/login');
      expect(el.querySelector('[role="alert"]')?.textContent).toContain(
        'incorrect',
      );
    });

    it('explains that an expired session must sign in again', async () => {
      await harness.navigateByUrl('/login?reason=session-expired');

      expect(page().querySelector('[role="status"]')?.textContent).toContain(
        'Your session has ended',
      );
    });

    describe('when the session could not be checked', () => {
      beforeEach(async () => {
        TestBed.inject(SessionHint).set();
        const restored = TestBed.inject(AuthSession).restore();
        await respondTo('/api/auth/refresh-token', null, {
          status: 503,
          statusText: 'Service Unavailable',
        });
        expect(await restored).toBe('unavailable');
      });

      it('sends protected pages to the login page with a retry instead of treating the user as signed out', async () => {
        await harness.navigateByUrl('/drivers');

        expect(router.url).toBe(
          '/login?reason=unavailable&returnUrl=%2Fdrivers',
        );
        expect(text('[role="status"]')).toContain(
          "couldn't check your session",
        );
        expect(text('.supplement button')).toBe('Try again');
      });

      it('restores the session with "Try again" once the service answers', async () => {
        await harness.navigateByUrl('/drivers');
        // Retry after the 5-second cool-down that followed the failure.
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(Date.now() + 10_000);
        page().querySelector<HTMLButtonElement>('.supplement button')?.click();
        vi.useRealTimers();

        await respondTo('/api/auth/refresh-token', someTokens(aUser()));
        await respondWithOrganizations([acme]);
        await harness.fixture.whenStable();

        expect(router.url).toBe('/drivers');
        expect(text('main h1')).toBe('Drivers');
      });
    });

    it('offers to sign out again when the sign-out was not confirmed', async () => {
      await harness.navigateByUrl('/login?reason=sign-out-incomplete');

      expect(text('[role="status"]')).toContain("didn't confirm the sign-out");
      page().querySelector<HTMLButtonElement>('.supplement button')?.click();
      await respondToLogout();
      await harness.fixture.whenStable();
      await new Promise((resolve) => setTimeout(resolve));
      await harness.fixture.whenStable();

      expect(router.url).toBe('/login');
      expect(page().querySelector('.supplement button')).toBeNull();
    });
  });

  describe('signed in', () => {
    it('provides the expected navigation entries', () => {
      expect(navItems.map((item) => item.label)).toEqual([
        'Dashboard',
        'Organizations',
        'Vehicles',
        'My Agreements',
        'Drivers',
        'Shipments',
        'Quotations',
        'Contracts',
        'Tracking',
      ]);
    });

    it('redirects the root URL to the dashboard', async () => {
      await signInAndOpen('/');

      expect(router.url).toBe('/dashboard');
      expect(text('main h1')).toBe('Dashboard');
    });

    it.each(placeholderItems)(
      'lazy-loads the $label page at $route',
      async ({ label, route }) => {
        await signInAndOpen(route);

        expect(text('main h1')).toBe(label);
        expect(text('fp-ui-breadcrumb [aria-current="page"]')).toBe(label);
        expect(text('aside a.active')).toBe(label);
        expect(TestBed.inject(Title).getTitle()).toBe(
          `${label} | ${APP_TITLE}`,
        );
      },
    );

    describe('organizations', () => {
      /**
       * Answers the list page's own request (`?page=1&pageSize=20`) and fails
       * if the page sent it more than once, then or right after the answer.
       * (`match` removes every request it finds, so a duplicate would
       * otherwise vanish unanswered, unseen by `verify()`.)
       */
      async function respondToList(organizations = [acme, globex]) {
        const backend = TestBed.inject(HttpTestingController);
        const isList = (r: HttpRequest<unknown>) =>
          r.url === '/api/organizations' && r.params.get('pageSize') === '20';
        for (let tick = 0; tick < 50; tick++) {
          const [request, ...duplicates] = backend.match(isList);
          if (request) {
            expect(duplicates).toHaveLength(0);
            request.flush(aPage(organizations, 1, 20));
            await harness.fixture.whenStable();
            await new Promise((resolve) => setTimeout(resolve));
            expect(backend.match(isList)).toHaveLength(0);
            return;
          }
          await new Promise((resolve) => setTimeout(resolve));
        }
        throw new Error('The organization list was not requested.');
      }

      it('lazy-loads the organization list at /organizations', async () => {
        await signInAndOpen('/organizations', [acme, globex]);
        await respondToList();

        expect(text('main h1')).toBe('Tổ chức');
        expect(text('fp-ui-breadcrumb [aria-current="page"]')).toBe('Tổ chức');
        expect(text('aside a.active')).toBe('Organizations');
        expect(TestBed.inject(Title).getTitle()).toBe(`Tổ chức | ${APP_TITLE}`);
        expect(
          page().querySelectorAll('table.organizations tbody tr'),
        ).toHaveLength(2);
      });

      it('keeps the active organization when the list is opened (B1)', async () => {
        await signInAndOpen('/organizations', [acme, globex]);
        await respondToList([globex, acme]);

        expect(text('fp-ui-account-menu .account-organization')).toBe(
          'Acme Logistics',
        );
        expect(text('tr[data-organization-id="org-acme"] .active-marker')).toBe(
          'Đang làm việc',
        );
        expect(
          page().querySelector(
            'tr[data-organization-id="org-globex"] .active-marker',
          ),
        ).toBeNull();
      });

      it('lazy-loads the create form under the list in the breadcrumb', async () => {
        await signInAndOpen('/organizations/new');

        const trail = Array.from(
          page().querySelectorAll('fp-ui-breadcrumb .crumb:not(.home)'),
        ).map((item) => item.textContent?.trim());
        expect(trail).toEqual(['Tổ chức', 'Tạo tổ chức']);
        expect(text('main h1')).toBe('Tạo tổ chức');
        expect(
          page().querySelector('fp-organization-create-page form'),
        ).not.toBeNull();
        expect(TestBed.inject(Title).getTitle()).toBe(
          'Tạo tổ chức | FreightPlatform Portal',
        );
        expect(text('aside a.active')).toBe('Organizations');
      });

      it('lazy-loads the profile, naming the organization in the breadcrumb', async () => {
        await signInAndOpen('/organizations/org-acme');
        // The static text until the organization is loaded.
        expect(text('fp-ui-breadcrumb [aria-current="page"]')).toBe(
          'Hồ sơ tổ chức',
        );

        const backend = TestBed.inject(HttpTestingController);
        let request;
        for (let tick = 0; tick < 50 && !request; tick++) {
          [request] = backend.match('/api/organizations/org-acme');
          await new Promise((resolve) => setTimeout(resolve));
        }
        request?.flush(acme);
        await new Promise((resolve) => setTimeout(resolve));
        await harness.fixture.whenStable();
        harness.detectChanges();

        expect(text('main h1')).toBe('Acme Logistics');
        expect(
          Array.from(
            page().querySelectorAll('fp-ui-breadcrumb .crumb:not(.home)'),
          ).map((item) => item.textContent?.trim()),
        ).toEqual(['Tổ chức', 'Acme Logistics']);
        expect(TestBed.inject(Title).getTitle()).toBe(
          'Hồ sơ tổ chức | FreightPlatform Portal',
        );
        expect(text('aside a.active')).toBe('Organizations');
      });

      it('lazy-loads the edit form from the profile’s Edit action, under the profile in the breadcrumb', async () => {
        const owned = { ...acme, membership: aMembership(['OWNER']) };
        await signInAndOpen('/organizations/org-acme', [owned]);
        const backend = TestBed.inject(HttpTestingController);
        const answerProfile = async () => {
          let request;
          for (let tick = 0; tick < 50 && !request; tick++) {
            [request] = backend.match('/api/organizations/org-acme');
            await new Promise((resolve) => setTimeout(resolve));
          }
          expect(request?.request.method).toBe('GET');
          request?.flush(owned);
          await new Promise((resolve) => setTimeout(resolve));
          await harness.fixture.whenStable();
          harness.detectChanges();
        };
        await answerProfile();

        const edit = page().querySelector<HTMLAnchorElement>('a.edit');
        expect(edit?.getAttribute('href')).toBe('/organizations/org-acme/edit');
        edit?.click();
        await harness.fixture.whenStable();
        // The edit page loads the latest profile itself.
        await answerProfile();

        expect(TestBed.inject(Router).url).toBe('/organizations/org-acme/edit');
        expect(text('main h1')).toBe('Chỉnh sửa hồ sơ tổ chức');
        const crumbs = Array.from(
          page().querySelectorAll<HTMLElement>(
            'fp-ui-breadcrumb .crumb:not(.home)',
          ),
        );
        expect(crumbs.map((item) => item.textContent?.trim())).toEqual([
          'Tổ chức',
          'Acme Logistics',
          'Chỉnh sửa',
        ]);
        expect(crumbs[1].getAttribute('href')).toBe('/organizations/org-acme');
        expect(TestBed.inject(Title).getTitle()).toBe(
          'Chỉnh sửa hồ sơ tổ chức | FreightPlatform Portal',
        );
        expect(
          page().querySelector('fp-organization-edit-page form'),
        ).not.toBeNull();
      });

      it('lazy-loads the members from the profile’s tab, under the profile in the breadcrumb', async () => {
        const owned = { ...acme, membership: aMembership(['OWNER']) };
        await signInAndOpen('/organizations/org-acme', [owned]);
        const backend = TestBed.inject(HttpTestingController);
        const answer = async (url: string, body: object) => {
          let request;
          for (let tick = 0; tick < 50 && !request; tick++) {
            [request] = backend.match((r) => r.url === url);
            await new Promise((resolve) => setTimeout(resolve));
          }
          expect(request?.request.method).toBe('GET');
          request?.flush(body);
          await new Promise((resolve) => setTimeout(resolve));
          await harness.fixture.whenStable();
          harness.detectChanges();
        };
        await answer('/api/organizations/org-acme', owned);

        const tab = Array.from(
          page().querySelectorAll<HTMLAnchorElement>('fp-organization-tabs a'),
        ).find((a) => a.textContent?.trim() === 'Thành viên');
        expect(tab?.getAttribute('href')).toBe(
          '/organizations/org-acme/members',
        );
        tab?.click();
        await harness.fixture.whenStable();
        // The members page reads the profile (permissions), then the list.
        await answer('/api/organizations/org-acme', owned);
        await answer('/api/organizations/org-acme/members', aPage([]));

        expect(TestBed.inject(Router).url).toBe(
          '/organizations/org-acme/members',
        );
        expect(
          Array.from(
            page().querySelectorAll('fp-ui-breadcrumb .crumb:not(.home)'),
          ).map((item) => item.textContent?.trim()),
        ).toEqual(['Tổ chức', 'Acme Logistics', 'Thành viên']);
        expect(TestBed.inject(Title).getTitle()).toBe(
          'Thành viên tổ chức | FreightPlatform Portal',
        );
        expect(
          page()
            .querySelector('fp-organization-tabs a[aria-current="page"]')
            ?.textContent?.trim(),
        ).toBe('Thành viên');
      });

      it('lazy-loads a member from the members list, under the members in the breadcrumb', async () => {
        const owned = { ...acme, membership: aMembership(['OWNER']) };
        const member = aMember({
          id: 'm-1',
          organizationId: 'org-acme',
          fullName: 'Tran Thi B',
        });
        await signInAndOpen('/organizations/org-acme/members', [owned]);
        const backend = TestBed.inject(HttpTestingController);
        const answer = async (url: string, body: object) => {
          let request;
          for (let tick = 0; tick < 50 && !request; tick++) {
            [request] = backend.match((r) => r.url === url);
            await new Promise((resolve) => setTimeout(resolve));
          }
          expect(request?.request.method).toBe('GET');
          request?.flush(body);
          await new Promise((resolve) => setTimeout(resolve));
          await harness.fixture.whenStable();
          harness.detectChanges();
        };
        await answer('/api/organizations/org-acme', owned);
        await answer('/api/organizations/org-acme/members', aPage([member]));

        const link = page().querySelector<HTMLAnchorElement>(
          'tbody a.member-link',
        );
        expect(link?.getAttribute('href')).toBe(
          '/organizations/org-acme/members/m-1',
        );
        link?.click();
        await harness.fixture.whenStable();
        await answer('/api/organizations/org-acme', owned);
        await answer('/api/organizations/org-acme/members/m-1', member);
        // An OWNER may change members: the roles' ranks are read too.
        await answer(
          '/api/organizations/org-acme/roles',
          theDefaultOrganizationRoles(),
        );

        expect(TestBed.inject(Router).url).toBe(
          '/organizations/org-acme/members/m-1',
        );
        expect(
          Array.from(
            page().querySelectorAll('fp-ui-breadcrumb .crumb:not(.home)'),
          ).map((item) => item.textContent?.trim()),
        ).toEqual(['Tổ chức', 'Acme Logistics', 'Thành viên', 'Tran Thi B']);
        expect(TestBed.inject(Title).getTitle()).toBe(
          'Chi tiết thành viên | FreightPlatform Portal',
        );
        // The members tab stays current on a member's page.
        expect(
          page()
            .querySelector('fp-organization-tabs a.active')
            ?.textContent?.trim(),
        ).toBe('Thành viên');
      });

      it('lazy-loads the invitations from the profile’s tab, under the profile in the breadcrumb', async () => {
        const owned = { ...acme, membership: aMembership(['OWNER']) };
        await signInAndOpen('/organizations/org-acme', [owned]);
        const backend = TestBed.inject(HttpTestingController);
        const answer = async (url: string, body: object) => {
          let request;
          for (let tick = 0; tick < 50 && !request; tick++) {
            [request] = backend.match((r) => r.url === url);
            await new Promise((resolve) => setTimeout(resolve));
          }
          expect(request?.request.method).toBe('GET');
          request?.flush(body);
          await new Promise((resolve) => setTimeout(resolve));
          await harness.fixture.whenStable();
          harness.detectChanges();
        };
        await answer('/api/organizations/org-acme', owned);

        const tab = Array.from(
          page().querySelectorAll<HTMLAnchorElement>('fp-organization-tabs a'),
        ).find((a) => a.textContent?.trim() === 'Lời mời');
        expect(tab?.getAttribute('href')).toBe(
          '/organizations/org-acme/invitations',
        );
        tab?.click();
        await harness.fixture.whenStable();
        // The page reads the profile (permissions), then the list and roles.
        await answer('/api/organizations/org-acme', owned);
        await answer('/api/organizations/org-acme/invitations', aPage([]));
        await answer(
          '/api/organizations/org-acme/roles',
          theDefaultOrganizationRoles(),
        );

        expect(TestBed.inject(Router).url).toBe(
          '/organizations/org-acme/invitations',
        );
        expect(
          Array.from(
            page().querySelectorAll('fp-ui-breadcrumb .crumb:not(.home)'),
          ).map((item) => item.textContent?.trim()),
        ).toEqual(['Tổ chức', 'Acme Logistics', 'Lời mời']);
        expect(TestBed.inject(Title).getTitle()).toBe(
          'Lời mời tổ chức | FreightPlatform Portal',
        );
        expect(
          page()
            .querySelector('fp-organization-tabs a[aria-current="page"]')
            ?.textContent?.trim(),
        ).toBe('Lời mời');
      });

      it('drops the organization name from the breadcrumb when the user changes', async () => {
        await signInAndOpen('/organizations/org-acme');
        const backend = TestBed.inject(HttpTestingController);
        let request;
        for (let tick = 0; tick < 50 && !request; tick++) {
          [request] = backend.match('/api/organizations/org-acme');
          await new Promise((resolve) => setTimeout(resolve));
        }
        request?.flush(acme);
        await new Promise((resolve) => setTimeout(resolve));
        await harness.fixture.whenStable();
        harness.detectChanges();
        expect(text('fp-ui-breadcrumb [aria-current="page"]')).toBe(
          'Acme Logistics',
        );

        const signedOut = TestBed.inject(AuthSession).signOut({
          navigate: false,
        });
        await new Promise((resolve) => setTimeout(resolve));
        harness.detectChanges();
        expect(text('fp-ui-breadcrumb [aria-current="page"]')).toBe(
          'Hồ sơ tổ chức',
        );
        await respondToLogout();
        await signedOut;
      });
    });

    it('renders every navigation entry inside the application shell', async () => {
      await signInAndOpen('/dashboard');

      const links = Array.from(page().querySelectorAll('aside a.item'));
      expect(links.map((link) => link.getAttribute('href'))).toEqual(
        navItems.map((item) => item.route),
      );
    });

    it('sends the login page back into the application', async () => {
      await signInAndOpen('/login');

      expect(router.url).toBe('/dashboard');
    });

    it('shows the account and active organization in the header', async () => {
      await signInAndOpen('/dashboard', [acme, globex]);

      expect(text('fp-ui-account-menu .account-name')).toBe(aUser().fullName);
      expect(text('fp-ui-account-menu .account-organization')).toBe(
        'Acme Logistics',
      );
    });

    it('switches the active organization from the account menu', async () => {
      await signInAndOpen('/dashboard', [acme, globex]);
      page()
        .querySelector<HTMLButtonElement>('fp-ui-account-menu button.account')
        ?.click();
      await harness.fixture.whenStable();

      const item = Array.from(
        document.querySelectorAll<HTMLElement>('.p-menu .p-menu-item'),
      ).find((element) => element.textContent?.trim() === 'Globex Freight');
      item?.querySelector<HTMLElement>('a, .p-menu-item-link')?.click();
      await harness.fixture.whenStable();

      expect(text('fp-ui-account-menu .account-organization')).toBe(
        'Globex Freight',
      );
      document.querySelectorAll('.p-menu').forEach((menu) => menu.remove());
    });

    it('signs out from the account menu and returns to the login page', async () => {
      await signInAndOpen('/dashboard');
      page()
        .querySelector<HTMLButtonElement>('fp-ui-account-menu button.account')
        ?.click();
      await harness.fixture.whenStable();

      const item = Array.from(
        document.querySelectorAll<HTMLElement>('.p-menu .p-menu-item'),
      ).find((element) => element.textContent?.trim() === 'Sign out');
      item?.querySelector<HTMLElement>('a, .p-menu-item-link')?.click();
      await respondToLogout();
      await harness.fixture.whenStable();
      await new Promise((resolve) => setTimeout(resolve));

      expect(router.url).toBe('/login');
      document.querySelectorAll('.p-menu').forEach((menu) => menu.remove());
    });

    describe('vehicle agreements', () => {
      const vehicleId = '0193a8c0-0000-7000-8000-0000000000f1';
      const agreementId = '0193a8c0-0000-7000-8000-0000000000e1';

      it('lazy-loads the agreements across vehicles at /vehicle-agreements', async () => {
        await signInAndOpen('/vehicle-agreements');
        const backend = TestBed.inject(HttpTestingController);
        let list;
        for (let tick = 0; tick < 50 && !list; tick++) {
          list = backend.match('/api/vehicle-operating-agreements')[0];
          await new Promise((resolve) => setTimeout(resolve));
        }
        list?.flush(
          aPage([
            aVehicleAgreement({
              id: agreementId,
              vehicleId,
              licensePlate: '51C12345',
              vehicleCode: 'VH-00000000000A',
            }),
          ]),
        );
        await new Promise((resolve) => setTimeout(resolve));
        await harness.fixture.whenStable();

        expect(text('main h1')).toBe('Hợp đồng của tôi');
        expect(text('fp-ui-breadcrumb [aria-current="page"]')).toBe(
          'Hợp đồng của tôi',
        );
        expect(text('aside a.active')).toBe('My Agreements');
        expect(TestBed.inject(Title).getTitle()).toBe(
          `Hợp đồng của tôi | ${APP_TITLE}`,
        );
        expect(page().querySelectorAll('li.record')).toHaveLength(1);
      });

      it('lazy-loads an agreement under the list, never under its vehicle', async () => {
        await signInAndOpen(`/vehicle-agreements/${vehicleId}/${agreementId}`);
        const backend = TestBed.inject(HttpTestingController);
        let agreement;
        for (let tick = 0; tick < 50 && !agreement; tick++) {
          agreement = backend.match(
            `/api/vehicles/${vehicleId}/operating-agreements/${agreementId}`,
          )[0];
          await new Promise((resolve) => setTimeout(resolve));
        }
        agreement?.flush(
          aVehicleAgreement({
            id: agreementId,
            vehicleId,
            agreementType: 'LEASE',
          }),
        );
        await new Promise((resolve) => setTimeout(resolve));
        await harness.fixture.whenStable();

        expect(
          page().querySelector('fp-vehicle-agreement-detail-page'),
        ).not.toBeNull();
        // Read alongside for its permissions, as under the vehicle.
        expect(backend.match(`/api/vehicles/${vehicleId}`)).toHaveLength(1);
        const trail = Array.from(
          page().querySelectorAll('fp-ui-breadcrumb .crumb:not(.home)'),
        ).map((item) => item.textContent?.trim());
        expect(trail).toEqual(['Hợp đồng của tôi', 'Cho thuê xe']);
        expect(text('main h1')).toBe('Hợp đồng cho thuê xe');
        expect(text('a.back')).toBe('Về hợp đồng của tôi');
        expect(page().querySelector('a.back')?.getAttribute('href')).toBe(
          '/vehicle-agreements',
        );
        expect(text('aside a.active')).toBe('My Agreements');
      });
    });

    describe('vehicles', () => {
      it('lazy-loads the vehicle list at /vehicles', async () => {
        await signInAndOpen('/vehicles');
        const backend = TestBed.inject(HttpTestingController);
        let list;
        let masterData;
        for (let tick = 0; tick < 50 && !(list && masterData); tick++) {
          list ??= backend.match('/api/vehicles?page=1&pageSize=20')[0];
          masterData ??= backend.match('/api/vehicle-types')[0];
          await new Promise((resolve) => setTimeout(resolve));
        }
        list?.flush(aPage([aVehicleSummary()], 1, 20));
        masterData?.flush(someVehicleMasterData());
        await new Promise((resolve) => setTimeout(resolve));
        await harness.fixture.whenStable();

        expect(text('main h1')).toBe('Phương tiện');
        expect(text('fp-ui-breadcrumb [aria-current="page"]')).toBe(
          'Phương tiện',
        );
        expect(text('aside a.active')).toBe('Vehicles');
        expect(TestBed.inject(Title).getTitle()).toBe(
          `Phương tiện | ${APP_TITLE}`,
        );
        expect(page().querySelectorAll('table.vehicles tbody tr')).toHaveLength(
          1,
        );
      });

      it('lazy-loads a vehicle under the list, named by its plate in the breadcrumb', async () => {
        const id = '0193a8c0-0000-7000-8000-0000000000f1';
        await signInAndOpen(`/vehicles/${id}`);
        expect(text('fp-ui-breadcrumb [aria-current="page"]')).toBe(
          'Chi tiết phương tiện',
        );

        const backend = TestBed.inject(HttpTestingController);
        let vehicle;
        let masterData;
        for (let tick = 0; tick < 50 && !(vehicle && masterData); tick++) {
          vehicle ??= backend.match(`/api/vehicles/${id}`)[0];
          masterData ??= backend.match('/api/vehicle-types')[0];
          await new Promise((resolve) => setTimeout(resolve));
        }
        vehicle?.flush(aVehicle({ id, licensePlate: '51C12345' }));
        masterData?.flush(someVehicleMasterData());
        await new Promise((resolve) => setTimeout(resolve));
        await harness.fixture.whenStable();

        // The page's ownership panel reads the current owner and the history.
        let current;
        let history;
        for (let tick = 0; tick < 50 && !(current && history); tick++) {
          current ??= backend.match(
            `/api/vehicles/${id}/ownerships/current`,
          )[0];
          history ??= backend.match(`/api/vehicles/${id}/ownerships`)[0];
          await new Promise((resolve) => setTimeout(resolve));
        }
        current?.flush(
          { status: 404, errorCode: 'Ownership.NoVerifiedOwner' },
          { status: 404, statusText: 'Not Found' },
        );
        history?.flush({
          items: [],
          page: 1,
          pageSize: 20,
          totalCount: 0,
          totalPages: 0,
        });
        await new Promise((resolve) => setTimeout(resolve));
        await harness.fixture.whenStable();

        const trail = Array.from(
          page().querySelectorAll('fp-ui-breadcrumb .crumb:not(.home)'),
        ).map((item) => item.textContent?.trim());
        expect(trail).toEqual(['Phương tiện', '51C12345']);
        expect(text('main h1')).toBe('51C12345');
        expect(TestBed.inject(Title).getTitle()).toBe(
          `Chi tiết phương tiện | ${APP_TITLE}`,
        );
        expect(text('aside a.active')).toBe('Vehicles');
      });

      it('lazy-loads the vehicle edit page under the vehicle, named by its plate', async () => {
        const id = '0193a8c0-0000-7000-8000-0000000000f1';
        await signInAndOpen(`/vehicles/${id}/edit`);

        const backend = TestBed.inject(HttpTestingController);
        let vehicle;
        let masterData;
        for (let tick = 0; tick < 50 && !(vehicle && masterData); tick++) {
          vehicle ??= backend.match(`/api/vehicles/${id}`)[0];
          masterData ??= backend.match('/api/vehicle-types')[0];
          await new Promise((resolve) => setTimeout(resolve));
        }
        vehicle?.flush(aVehicle({ id, licensePlate: '51C12345' }));
        masterData?.flush(someVehicleMasterData());
        await new Promise((resolve) => setTimeout(resolve));
        await harness.fixture.whenStable();

        expect(page().querySelector('fp-vehicle-edit-page')).not.toBeNull();
        expect(page().querySelector('fp-vehicle-detail-page')).toBeNull();
        const trail = Array.from(
          page().querySelectorAll('fp-ui-breadcrumb .crumb:not(.home)'),
        ).map((item) => item.textContent?.trim());
        expect(trail).toEqual(['Phương tiện', '51C12345', 'Chỉnh sửa']);
        expect(text('main h1')).toBe('Chỉnh sửa phương tiện');
        expect(TestBed.inject(Title).getTitle()).toBe(
          `Chỉnh sửa phương tiện | ${APP_TITLE}`,
        );
        expect(text('aside a.active')).toBe('Vehicles');
      });

      it('lazy-loads an operating agreement under its vehicle, named by its type', async () => {
        const id = '0193a8c0-0000-7000-8000-0000000000f1';
        const agreementId = '0193a8c0-0000-7000-8000-0000000000e1';
        await signInAndOpen(`/vehicles/${id}/agreements/${agreementId}`);

        const backend = TestBed.inject(HttpTestingController);
        let agreement;
        for (let tick = 0; tick < 50 && !agreement; tick++) {
          agreement = backend.match(
            `/api/vehicles/${id}/operating-agreements/${agreementId}`,
          )[0];
          await new Promise((resolve) => setTimeout(resolve));
        }
        agreement?.flush(
          aVehicleAgreement({
            id: agreementId,
            vehicleId: id,
            agreementType: 'LEASE',
          }),
        );
        await new Promise((resolve) => setTimeout(resolve));
        await harness.fixture.whenStable();

        expect(
          page().querySelector('fp-vehicle-agreement-detail-page'),
        ).not.toBeNull();
        expect(page().querySelector('fp-vehicle-detail-page')).toBeNull();
        // The vehicle is read once alongside, only for its permissions (the
        // submit action): it does not name the vehicle crumb.
        expect(backend.match(`/api/vehicles/${id}`)).toHaveLength(1);
        const trail = Array.from(
          page().querySelectorAll('fp-ui-breadcrumb .crumb:not(.home)'),
        ).map((item) => item.textContent?.trim());
        expect(trail).toEqual([
          'Phương tiện',
          'Chi tiết phương tiện',
          'Cho thuê xe',
        ]);
        expect(text('main h1')).toBe('Hợp đồng cho thuê xe');
        expect(TestBed.inject(Title).getTitle()).toBe(
          `Hợp đồng khai thác | ${APP_TITLE}`,
        );
        expect(text('aside a.active')).toBe('Vehicles');
      });

      it('lazy-loads agreement creation at /vehicles/:id/agreements/new, not as an agreement id', async () => {
        const id = '0193a8c0-0000-7000-8000-0000000000f1';
        await signInAndOpen(`/vehicles/${id}/agreements/new`);
        const backend = TestBed.inject(HttpTestingController);
        let vehicle;
        for (let tick = 0; tick < 50 && !vehicle; tick++) {
          vehicle = backend.match(`/api/vehicles/${id}`)[0];
          await new Promise((resolve) => setTimeout(resolve));
        }
        // Without AGREEMENT.MANAGE: nothing more is read.
        vehicle?.flush(aVehicle({ id, permissions: [] }));
        await new Promise((resolve) => setTimeout(resolve));
        await harness.fixture.whenStable();

        expect(
          page().querySelector('fp-vehicle-agreement-create-page'),
        ).not.toBeNull();
        expect(
          page().querySelector('fp-vehicle-agreement-detail-page'),
        ).toBeNull();
        expect(
          backend.match((r) => r.url.endsWith('/operating-agreements/new')),
        ).toHaveLength(0);
        const trail = Array.from(
          page().querySelectorAll('fp-ui-breadcrumb .crumb:not(.home)'),
        ).map((item) => item.textContent?.trim());
        expect(trail).toEqual([
          'Phương tiện',
          'Chi tiết phương tiện',
          'Tạo hợp đồng khai thác',
        ]);
        expect(text('main h1')).toBe('Tạo hợp đồng khai thác');
        expect(TestBed.inject(Title).getTitle()).toBe(
          `Tạo hợp đồng khai thác | ${APP_TITLE}`,
        );
      });

      it('lazy-loads vehicle registration at /vehicles/new, not as a vehicle id', async () => {
        await signInAndOpen('/vehicles/new');
        const backend = TestBed.inject(HttpTestingController);
        let masterData;
        for (let tick = 0; tick < 50 && !masterData; tick++) {
          masterData = backend.match('/api/vehicle-types')[0];
          await new Promise((resolve) => setTimeout(resolve));
        }
        masterData?.flush(someVehicleMasterData());
        await new Promise((resolve) => setTimeout(resolve));
        await harness.fixture.whenStable();

        expect(page().querySelector('fp-vehicle-register-page')).not.toBeNull();
        expect(page().querySelector('fp-vehicle-detail-page')).toBeNull();
        expect(
          backend.match((r) => r.url === '/api/vehicles/new'),
        ).toHaveLength(0);
        const trail = Array.from(
          page().querySelectorAll('fp-ui-breadcrumb .crumb:not(.home)'),
        ).map((item) => item.textContent?.trim());
        expect(trail).toEqual(['Phương tiện', 'Đăng ký phương tiện']);
        expect(text('main h1')).toBe('Đăng ký phương tiện');
        expect(TestBed.inject(Title).getTitle()).toBe(
          `Đăng ký phương tiện | ${APP_TITLE}`,
        );
        expect(text('aside a.active')).toBe('Vehicles');
      });
    });

    it('shows the Not Found page inside the shell for unknown URLs', async () => {
      await signInAndOpen('/does/not/exist');

      expect(page().querySelector('main fp-ui-not-found-page')).not.toBeNull();
      expect(text('main h2')).toBe('Page not found');
      expect(text('fp-ui-breadcrumb [aria-current="page"]')).toBe(
        'Page not found',
      );
      expect(TestBed.inject(Title).getTitle()).toBe(
        `Page not found | ${APP_TITLE}`,
      );
    });

    it('shows the Access Denied page', async () => {
      await signInAndOpen('/access-denied');

      expect(
        page().querySelector('main fp-ui-access-denied-page'),
      ).not.toBeNull();
      expect(text('main h2')).toBe('Access denied');
    });

    it('explains when an organization is required', async () => {
      await signInAndOpen('/access-denied?reason=organization-required', []);

      expect(text('main h2')).toBe('Organization required');
    });
  });
});
