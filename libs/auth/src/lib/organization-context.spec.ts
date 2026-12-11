import { Component } from '@angular/core';
import { provideRouter } from '@angular/router';
import { HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Organization } from '@freight-platform/models';
import {
  anOrganization,
  aPage,
  aPlatformAdmin,
  aUser,
  someTokens,
} from '@freight-platform/models/testing';
import { AuthSession } from './auth-session';
import { OrganizationContext } from './organization-context';
import {
  provideAuthTesting,
  respondTo,
  respondToLogout,
  TEST_START as START,
} from '../testing';

const acme = anOrganization({
  id: 'org-acme',
  organizationName: 'Acme Logistics',
});
const globex = anOrganization({
  id: 'org-globex',
  organizationName: 'Globex Freight',
});
const STORAGE_KEY = 'fp.test.activeOrganization';

@Component({ template: '' })
class BlankPage {}

describe('OrganizationContext', () => {
  let session: AuthSession;
  let context: OrganizationContext;
  let backend: HttpTestingController;

  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: '**', component: BlankPage }]),
        ...provideAuthTesting({ now: START }),
      ],
    });
    session = TestBed.inject(AuthSession);
    context = TestBed.inject(OrganizationContext);
    backend = TestBed.inject(HttpTestingController);
  });

  afterEach(() => backend.verify());

  async function signIn(user = aUser()) {
    const result = session.login('dispatcher@example.test', 'Correct-horse-42');
    await respondTo('/api/auth/login', someTokens(user));
    await result;
  }

  function respondWith(organizations: readonly Organization[]) {
    backend
      .expectOne((r) => r.url === '/api/organizations')
      .flush(aPage(organizations));
  }

  it('is idle and empty without a session', async () => {
    expect(context.status()).toBe('idle');
    expect(context.organizations()).toEqual([]);
    expect(context.activeOrganization()).toBeNull();
    await expect(context.whenSettled()).resolves.toBe('idle');
  });

  it('loads the memberships on sign-in and activates the first one', async () => {
    await signIn();
    expect(context.status()).toBe('loading');
    const settled = context.whenSettled();

    respondWith([acme, globex]);

    await expect(settled).resolves.toBe('ready');
    expect(context.organizations()).toEqual([acme, globex]);
    expect(context.activeOrganization()).toEqual(acme);
  });

  it('has no active organization when the user belongs to none', async () => {
    await signIn();
    respondWith([]);

    expect(context.status()).toBe('ready');
    expect(context.activeOrganization()).toBeNull();
  });

  it('switches to another membership and remembers the choice for the user', async () => {
    await signIn();
    respondWith([acme, globex]);

    expect(context.select('org-globex')).toBe(true);

    expect(context.activeOrganization()).toEqual(globex);
    expect(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null')).toEqual({
      userId: aUser().id,
      organizationId: 'org-globex',
    });
  });

  it('refuses to switch to an organization the user is not a member of', async () => {
    await signIn();
    respondWith([acme]);

    expect(context.select('org-other')).toBe(false);
    expect(context.activeOrganization()).toEqual(acme);
  });

  it('restores the remembered organization when it is still a membership', async () => {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ userId: aUser().id, organizationId: 'org-globex' }),
    );
    await signIn();
    respondWith([acme, globex]);

    expect(context.activeOrganization()).toEqual(globex);
  });

  it('ignores a remembered organization of another user or a lost membership', async () => {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ userId: 'someone-else', organizationId: 'org-globex' }),
    );
    await signIn();
    respondWith([acme, globex]);
    expect(context.activeOrganization()).toEqual(acme);
  });

  it('clears the organizations on sign-out', async () => {
    await signIn();
    respondWith([acme]);

    const out = session.signOut({ navigate: false });
    await respondToLogout();
    await out;

    expect(context.status()).toBe('idle');
    expect(context.organizations()).toEqual([]);
    expect(context.activeOrganization()).toBeNull();
  });

  it('reports an error when the memberships cannot be loaded', async () => {
    await signIn();
    backend
      .expectOne((r) => r.url === '/api/organizations')
      .flush(null, { status: 500, statusText: 'Server Error' });

    expect(context.status()).toBe('error');
    expect(context.activeOrganization()).toBeNull();
  });

  it('reloads the memberships on demand', async () => {
    await signIn();
    respondWith([acme]);

    context.reload();
    respondWith([acme, globex]);

    expect(context.organizations()).toEqual([acme, globex]);
  });

  it("drops the previous user's organizations at once when another user takes over the session", async () => {
    await signIn(aUser());
    respondWith([acme, globex]);
    expect(context.activeOrganization()).toEqual(acme);

    // Another tab signed in to the shared cookie as another user.
    await signIn(aPlatformAdmin());

    // Before the new memberships have arrived: nothing of the previous user remains.
    expect(context.status()).toBe('loading');
    expect(context.organizations()).toEqual([]);
    expect(context.activeOrganization()).toBeNull();
    respondWith([globex]);
    expect(context.organizations()).toEqual([globex]);
  });
});
