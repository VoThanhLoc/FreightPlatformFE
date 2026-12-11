import { TestBed } from '@angular/core/testing';
import { provideRouter, Router, Routes } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { OrganizationPermissions } from '@freight-platform/models';
import {
  anOrganization,
  aPlatformAdmin,
  aUser,
} from '@freight-platform/models/testing';
import { PLATFORM_ADMIN_ACCESS } from './access';
import { authGuard, guestGuard, requireAccess } from './guards';
import { AuthSession, SessionHint } from '@freight-platform/auth';
import {
  provideAuthTesting,
  respondTo,
  respondWithOrganizations,
  signInForTest as signIn,
} from '@freight-platform/auth/testing';
import { BlankPage } from './testing';

const routes: Routes = [
  { path: 'login', canActivate: [guestGuard], component: BlankPage },
  { path: 'access-denied', component: BlankPage },
  { path: 'home', canActivate: [authGuard], component: BlankPage },
  {
    path: 'admin',
    canActivate: [requireAccess(PLATFORM_ADMIN_ACCESS)],
    component: BlankPage,
  },
  {
    path: 'org',
    canActivate: [requireAccess({ organization: true })],
    component: BlankPage,
  },
  {
    path: 'members',
    canActivate: [
      requireAccess({
        organizationPermissions: [OrganizationPermissions.MemberRead],
      }),
    ],
    component: BlankPage,
  },
  {
    path: 'manage',
    canActivate: [
      requireAccess({
        organizationPermissions: [OrganizationPermissions.MemberManage],
      }),
    ],
    component: BlankPage,
  },
  { path: '', component: BlankPage },
];

describe('route guards', () => {
  let harness: RouterTestingHarness;
  let router: Router;

  beforeEach(async () => {
    localStorage.clear();
    TestBed.configureTestingModule({
      providers: [provideRouter(routes), ...provideAuthTesting()],
    });
    harness = await RouterTestingHarness.create();
    router = TestBed.inject(Router);
  });

  const go = (url: string) => harness.navigateByUrl(url).then(() => router.url);

  describe('unauthenticated users', () => {
    it.each(['/home', '/admin', '/org', '/members'])(
      'are sent from %s to the login page with a return URL',
      async (url) => {
        expect(await go(url)).toBe(
          `/login?returnUrl=${encodeURIComponent(url)}`,
        );
      },
    );

    it('can open the login page', async () => {
      expect(await go('/login')).toBe('/login');
    });
  });

  describe('when the session could not be checked (unavailable)', () => {
    beforeEach(async () => {
      // The API could not be reached at startup: the session hint is set,
      // the refresh fails with a network error.
      TestBed.inject(SessionHint).set();
      const restored = TestBed.inject(AuthSession).restore();
      await respondTo('/api/auth/refresh-token', null, {
        status: 503,
        statusText: 'Service Unavailable',
      });
      expect(await restored).toBe('unavailable');
    });

    it.each(['/home', '/admin', '/members'])(
      'are sent from %s to the login page with reason=unavailable, not as signed out',
      async (url) => {
        expect(await go(url)).toBe(
          `/login?reason=unavailable&returnUrl=${encodeURIComponent(url)}`,
        );
      },
    );
  });

  describe('signed-in users', () => {
    it('pass authGuard and are sent away from the login page', async () => {
      await signIn(aUser());
      expect(await go('/home')).toBe('/home');
      expect(await go('/login')).toBe('/');
    });

    it('without the platform role are denied the admin route', async () => {
      await signIn(aUser());
      expect(await go('/admin')).toBe('/access-denied');
    });

    it('with PLATFORM_ADMIN pass the admin route', async () => {
      await signIn(aPlatformAdmin());
      expect(await go('/admin')).toBe('/admin');
    });

    it('without an active organization are told an organization is required', async () => {
      await signIn(aUser());
      const navigation = go('/org');
      await respondWithOrganizations([]);
      expect(await navigation).toBe(
        '/access-denied?reason=organization-required',
      );
    });

    it('wait for the memberships, then pass organization-scoped routes they are allowed', async () => {
      await signIn(aUser());
      const navigation = go('/members');
      await respondWithOrganizations([anOrganization()]);
      expect(await navigation).toBe('/members');
    });

    it('are denied organization routes their role does not allow', async () => {
      await signIn(aUser());
      const navigation = go('/manage');
      await respondWithOrganizations([anOrganization()]);
      expect(await navigation).toBe('/access-denied');
    });

    it('as platform administrator get no organization access without a membership', async () => {
      await signIn(aPlatformAdmin());
      const navigation = go('/members');
      await respondWithOrganizations([]);
      expect(await navigation).toBe(
        '/access-denied?reason=organization-required',
      );
    });
  });
});
