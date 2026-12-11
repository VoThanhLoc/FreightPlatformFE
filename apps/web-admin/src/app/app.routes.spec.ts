import { HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Title } from '@angular/platform-browser';
import {
  provideRouter,
  Router,
  withComponentInputBinding,
} from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { AuthSession } from '@freight-platform/auth';
import {
  provideAuthTesting,
  respondTo,
  respondToLogout,
  signInForTest,
} from '@freight-platform/auth/testing';
import {
  aPlatformAdmin,
  aUser,
  someTokens,
} from '@freight-platform/models/testing';
import { provideAppTitle } from '@freight-platform/ui';
import { appRoutes } from './app.routes';
import { NOT_ADMIN_MESSAGE } from './features/login/login-page';
import { ADMIN_NAVIGATION } from './layout/navigation';

const APP_TITLE = 'FreightPlatform Admin';
const navItems = ADMIN_NAVIGATION.flatMap((section) => section.items);

describe('Admin routing', () => {
  let harness: RouterTestingHarness;
  let router: Router;
  let backend: HttpTestingController;

  beforeEach(async () => {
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
    backend = TestBed.inject(HttpTestingController);
  });

  // Also proves the admin app never requests organization memberships:
  // platform administrators get no implicit organization access.
  afterEach(() => backend.verify());

  const page = () => harness.routeNativeElement as HTMLElement;
  const text = (selector: string) =>
    page().querySelector(selector)?.textContent?.trim();

  async function submitLogin() {
    const el = page();
    for (const [id, value] of [
      ['fp-login-identifier', 'operator@example.test'],
      ['fp-login-password', 'Correct-horse-42'],
    ]) {
      const input = el.querySelector<HTMLInputElement>(
        `#${id}`,
      ) as HTMLInputElement;
      input.value = value;
      input.dispatchEvent(new Event('input'));
    }
    el.querySelector<HTMLButtonElement>('button[type="submit"]')?.click();
  }

  describe('signed out', () => {
    it('sends administrative pages to the login page', async () => {
      await harness.navigateByUrl('/platform-fees');

      expect(router.url).toBe('/login?returnUrl=%2Fplatform-fees');
      expect(
        page().querySelector('fp-ui-login-panel .brand-label')?.textContent,
      ).toBe('Admin');
    });

    it('signs a platform administrator in and returns to the requested page', async () => {
      await harness.navigateByUrl('/login?returnUrl=%2Faudit-logs');
      await submitLogin();
      await respondTo('/api/auth/login', someTokens(aPlatformAdmin()));
      await harness.fixture.whenStable();
      await new Promise((resolve) => setTimeout(resolve));
      await harness.fixture.whenStable();

      expect(router.url).toBe('/audit-logs');
      expect(text('main h1')).toBe('Audit Logs');
    });

    it('keeps a non-admin account signed in, explains it and never signs it out by itself', async () => {
      await harness.navigateByUrl('/login');
      await submitLogin();
      await respondTo('/api/auth/login', someTokens(aUser()));
      await new Promise((resolve) => setTimeout(resolve));
      await harness.fixture.whenStable();

      expect(router.url).toBe('/login');
      expect(text('[role="alert"]')).toBe(NOT_ADMIN_MESSAGE);
      expect(text('.signed-in-account')).toContain(aUser().fullName);
      expect(text('.signed-in-account')).toContain(
        'replaces the session that the Portal and Admin share',
      );
      expect(text('.supplement button')).toBe('Sign out');
      // The shared Portal/Admin session stays: no logout request (afterEach verifies).
      expect(TestBed.inject(AuthSession).isAuthenticated()).toBe(true);
    });

    it('ignores an off-site return URL after sign-in', async () => {
      await harness.navigateByUrl('/login?returnUrl=%2F%2Fevil.example');
      await submitLogin();
      await respondTo('/api/auth/login', someTokens(aPlatformAdmin()));
      await harness.fixture.whenStable();
      await new Promise((resolve) => setTimeout(resolve));

      expect(router.url).toBe('/dashboard');
    });
  });

  describe('signed in without PLATFORM_ADMIN (shared Portal session)', () => {
    beforeEach(() => signInForTest(aUser()));

    it.each(navItems)(
      'sends $route to the login page without ending the session',
      async ({ route }) => {
        await harness.navigateByUrl(route);

        expect(router.url).toBe(
          `/login?returnUrl=${encodeURIComponent(route)}`,
        );
        expect(text('[role="alert"]')).toBe(NOT_ADMIN_MESSAGE);
        expect(TestBed.inject(AuthSession).isAuthenticated()).toBe(true);
      },
    );

    it('never shows the administrative shell', async () => {
      await harness.navigateByUrl('/access-denied');

      expect(router.url).toBe('/login?returnUrl=%2Faccess-denied');
      expect(page().querySelector('fp-ui-app-shell')).toBeNull();
    });

    it('signs out only when the user asks to', async () => {
      await harness.navigateByUrl('/login');
      page().querySelector<HTMLButtonElement>('.supplement button')?.click();
      await respondToLogout();
      await new Promise((resolve) => setTimeout(resolve));
      await harness.fixture.whenStable();

      expect(TestBed.inject(AuthSession).isAuthenticated()).toBe(false);
      expect(page().querySelector('[role="alert"]')).toBeNull();
      expect(page().querySelector('.signed-in-account')).toBeNull();
    });
  });

  describe('signed in as platform administrator', () => {
    beforeEach(() => signInForTest(aPlatformAdmin()));

    it('provides the expected navigation entries', () => {
      expect(navItems.map((item) => item.label)).toEqual([
        'Dashboard',
        'Organizations',
        'Users',
        'System Configuration',
        'Platform Fees',
        'Audit Logs',
      ]);
    });

    it('redirects the root URL to the dashboard', async () => {
      await harness.navigateByUrl('/');

      expect(router.url).toBe('/dashboard');
      expect(text('main h1')).toBe('Dashboard');
    });

    it.each(navItems)(
      'lazy-loads the $label page at $route',
      async ({ label, route }) => {
        await harness.navigateByUrl(route);

        expect(text('main h1')).toBe(label);
        expect(text('fp-ui-breadcrumb [aria-current="page"]')).toBe(label);
        expect(text('aside a.active')).toBe(label);
        expect(TestBed.inject(Title).getTitle()).toBe(
          `${label} | ${APP_TITLE}`,
        );
      },
    );

    it('renders every navigation entry inside the application shell', async () => {
      await harness.navigateByUrl('/dashboard');

      const links = Array.from(page().querySelectorAll('aside a.item'));
      expect(links.map((link) => link.getAttribute('href'))).toEqual(
        navItems.map((item) => item.route),
      );
    });

    it('shows the account without an organization switcher', async () => {
      await harness.navigateByUrl('/dashboard');

      expect(text('fp-ui-account-menu .account-name')).toBe(
        aPlatformAdmin().fullName,
      );
      expect(
        page().querySelector('fp-ui-account-menu .account-organization'),
      ).toBeNull();
    });

    it('shows the Not Found page inside the shell for unknown URLs', async () => {
      await harness.navigateByUrl('/does/not/exist');

      expect(page().querySelector('main fp-ui-not-found-page')).not.toBeNull();
      expect(text('main h2')).toBe('Page not found');
      expect(TestBed.inject(Title).getTitle()).toBe(
        `Page not found | ${APP_TITLE}`,
      );
    });

    it('shows the Access Denied page', async () => {
      await harness.navigateByUrl('/access-denied');

      expect(
        page().querySelector('main fp-ui-access-denied-page'),
      ).not.toBeNull();
      expect(text('main h2')).toBe('Access denied');
    });
  });

  describe('signed in as platform administrator without IDENTITY.USER.READ', () => {
    beforeEach(() => signInForTest(aPlatformAdmin({ permissions: [] })));

    it('denies the user lookup, which needs the platform permission', async () => {
      await harness.navigateByUrl('/users');

      expect(router.url).toBe('/access-denied');
      expect(page().querySelector('fpa-user-lookup-page')).toBeNull();
      expect(text('main h2')).toBe('Access denied');
    });

    it('still opens the other administrative pages', async () => {
      await harness.navigateByUrl('/organizations');

      expect(text('main h1')).toBe('Organizations');
    });
  });
});
