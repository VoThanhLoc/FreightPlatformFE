import { HttpRequest } from '@angular/common/http';
import {
  HttpTestingController,
  TestRequest,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { AuthSession } from '@freight-platform/auth';
import {
  provideAuthTesting,
  respondToLogout,
  respondWithOrganizations,
  signInForTest,
} from '@freight-platform/auth/testing';
import { Organization } from '@freight-platform/models';
import {
  aMembership,
  anOrganization,
  aPage,
  aUser,
} from '@freight-platform/models/testing';
import { OrganizationListPage } from './organization-list-page';

const acme = anOrganization({
  id: 'org-acme',
  organizationCode: 'ACME',
  organizationName: 'Acme Logistics',
  organizationType: 'TRANSPORT_COMPANY',
  membership: aMembership(['OWNER']),
});
const globex = anOrganization({
  id: 'org-globex',
  organizationCode: 'GLOBEX',
  organizationName: 'Globex Freight',
  organizationType: 'SHIPPER',
  status: 'SUSPENDED',
  membership: aMembership(['DRIVER']),
});
/** A membership whose roles grant nothing here (e.g. a role added later). */
const initech = anOrganization({
  id: 'org-initech',
  organizationCode: 'INITECH',
  organizationName: 'Initech',
  organizationType: 'OTHER',
  membership: { memberId: 'member-x', roles: ['AUDITOR'], permissions: [] },
});

const isListRequest = (request: HttpRequest<unknown>) =>
  request.url === '/api/organizations' &&
  request.params.get('pageSize') === '20';

describe('OrganizationListPage', () => {
  let harness: RouterTestingHarness;
  let backend: HttpTestingController;

  beforeEach(async () => {
    localStorage.clear();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: 'organizations', component: OrganizationListPage },
          { path: 'organizations/:id', children: [] },
        ]),
        provideAuthTesting(),
      ],
    });
    backend = TestBed.inject(HttpTestingController);
    harness = await RouterTestingHarness.create();
  });

  afterEach(() => backend.verify());

  const el = () => harness.routeNativeElement as HTMLElement;
  const text = (selector: string) =>
    el().querySelector(selector)?.textContent?.replace(/\s+/g, ' ').trim();
  const row = (id: string) =>
    el().querySelector<HTMLElement>(`tr[data-organization-id="${id}"]`);
  const cells = (id: string) =>
    Array.from(row(id)?.querySelectorAll('td') ?? []).map((cell) =>
      cell.textContent?.replace(/\s+/g, ' ').trim(),
    );

  async function settle() {
    for (let i = 0; i < 3; i++) {
      await new Promise((resolve) => setTimeout(resolve));
      harness.detectChanges();
      await harness.fixture.whenStable();
    }
  }

  /** Waits for the page's request (the auth interceptor sends it asynchronously). */
  async function listRequest(): Promise<TestRequest> {
    for (let tick = 0; tick < 50; tick++) {
      const [request, ...others] = backend.match(isListRequest);
      if (request) {
        expect(others).toHaveLength(0);
        return request;
      }
      await new Promise((resolve) => setTimeout(resolve));
    }
    throw new Error('The organization list was not requested.');
  }

  async function answer(
    items: readonly Organization[],
    page = 1,
    totalCount = items.length,
  ) {
    const request = await listRequest();
    request.flush(aPage(items, page, 20, totalCount));
    await settle();
    return request;
  }

  async function fail(status: number, headers: Record<string, string> = {}) {
    const request = await listRequest();
    request.flush(
      {
        status,
        title: 'Problem',
        detail: 'Not for users.',
        traceId: 'trace-7',
      },
      { status, statusText: 'Error', headers },
    );
    await settle();
  }

  /** Signs in, opens the page and answers the header's memberships request. */
  async function open(url = '/organizations', memberships = [acme, globex]) {
    await signInForTest(aUser());
    await harness.navigateByUrl(url);
    await respondWithOrganizations(memberships);
    await settle();
  }

  const buttonNamed = (name: string) =>
    Array.from(el().querySelectorAll<HTMLButtonElement>('button')).find(
      (button) => button.textContent?.trim() === name,
    );

  describe('listing', () => {
    it('asks the API for the first page of 20, then shows each organization', async () => {
      await open();
      expect(text('fp-ui-loading-state')).toContain('Đang tải');

      const request = await answer([acme, globex]);

      expect(request.request.method).toBe('GET');
      expect(request.request.params.get('page')).toBe('1');
      expect(request.request.params.has('type')).toBe(false);
      expect(request.request.headers.get('Authorization')).toMatch(/^Bearer /);
      expect(
        row('org-acme')
          ?.querySelector('.organization-name')
          ?.textContent?.trim(),
      ).toBe('Acme Logistics');
      expect(
        row('org-acme')
          ?.querySelector('.organization-code')
          ?.textContent?.trim(),
      ).toBe('ACME');
      expect(
        row('org-acme')?.querySelector('.active-marker')?.textContent?.trim(),
      ).toBe('Đang làm việc');
      expect(cells('org-acme').slice(1)).toEqual([
        'Công ty vận tải',
        'Chủ sở hữu',
        'Đang hoạt động',
        'Xem',
      ]);
      expect(row('org-globex')?.querySelector('.active-marker')).toBeNull();
      expect(cells('org-globex').slice(1)).toEqual([
        'Chủ hàng',
        'Tài xế',
        'Tạm ngưng',
        'Xem',
      ]);
      expect(
        row('org-globex')
          ?.querySelector('fp-ui-status-tag [data-status]')
          ?.getAttribute('data-status'),
      ).toBe('SUSPENDED');
      expect(el().querySelector('fp-ui-loading-state')).toBeNull();
    });

    it('keeps the order the API returns (sorted by name on the server)', async () => {
      await open();
      await answer([globex, acme]);

      const ids = Array.from(el().querySelectorAll('tbody tr'), (tr) =>
        tr.getAttribute('data-organization-id'),
      );
      expect(ids).toEqual(['org-globex', 'org-acme']);
    });

    it('shows codes the app has no label for as they are', async () => {
      await open();
      await answer([
        anOrganization({
          id: 'org-new',
          organizationType: 'FERRY' as never,
          status: 'ARCHIVED' as never,
          membership: { memberId: 'm', roles: ['AUDITOR'], permissions: [] },
        }),
      ]);

      expect(cells('org-new').slice(1, 4)).toEqual([
        'FERRY',
        'AUDITOR',
        'ARCHIVED',
      ]);
    });

    it('always offers to create an organization (any signed-in user may)', async () => {
      await open();
      await answer([acme]);

      const create = el().querySelector<HTMLAnchorElement>('a.create');
      expect(create?.textContent?.trim()).toBe('Tạo tổ chức');
      expect(create?.getAttribute('href')).toBe('/organizations/new');
    });
  });

  describe('permissions', () => {
    it('links to an organization only where its own membership grants ORGANIZATION.READ', async () => {
      await open();
      await answer([acme, initech]);

      const view = row('org-acme')?.querySelector<HTMLAnchorElement>('a');
      expect(view?.getAttribute('href')).toBe('/organizations/org-acme');
      expect(view?.getAttribute('aria-label')).toBe('Xem Acme Logistics');
      expect(row('org-initech')?.querySelector('a')).toBeNull();
    });

    it('decides from the row, not the active organization (B1)', async () => {
      // The active organization (Initech, first membership) grants nothing...
      await open('/organizations', [initech, acme]);
      await answer([initech, acme]);

      expect(
        text('tr[data-organization-id="org-initech"] .active-marker'),
      ).toBe('Đang làm việc');
      expect(row('org-initech')?.querySelector('a')).toBeNull();
      // ...yet Acme, where the user is OWNER, can be opened.
      expect(row('org-acme')?.querySelector('a')).not.toBeNull();
    });

    it('never changes the active organization', async () => {
      await open('/organizations', [globex, acme]);
      await answer([acme, globex]);

      expect(text('tr[data-organization-id="org-globex"] .active-marker')).toBe(
        'Đang làm việc',
      );
      expect(row('org-acme')?.querySelector('.active-marker')).toBeNull();
    });
  });

  describe('filter and paging', () => {
    it('filters by the type in the URL', async () => {
      await open('/organizations?type=SHIPPER&page=2');
      const request = await answer([globex], 2, 21);

      expect(request.request.params.get('type')).toBe('SHIPPER');
      expect(request.request.params.get('page')).toBe('2');
      expect(el().querySelector<HTMLSelectElement>('select')?.value).toBe(
        'SHIPPER',
      );
    });

    it.each(['shipper', '  SHIPPER ', ' Shipper'])(
      'accepts the type %j in any case, padded, as the API does',
      async (type) => {
        await open(`/organizations?type=${encodeURIComponent(type)}`);
        const request = await answer([globex]);

        expect(request.request.params.get('type')).toBe('SHIPPER');
        expect(el().querySelector<HTMLSelectElement>('select')?.value).toBe(
          'SHIPPER',
        );
        // The URL is left as it was.
        expect(TestBed.inject(Router).url).toBe(
          `/organizations?type=${encodeURIComponent(type)}`,
        );
      },
    );

    it('ignores an unknown type or an invalid page in the URL', async () => {
      await open('/organizations?type=PIRATE&page=-3');
      const request = await answer([acme]);

      expect(request.request.params.has('type')).toBe(false);
      expect(request.request.params.get('page')).toBe('1');
      expect(el().querySelector<HTMLSelectElement>('select')?.value).toBe('');
    });

    it('filters from the select, back on the first page', async () => {
      await open('/organizations?page=2');
      await answer([acme], 2, 25);

      const select = el().querySelector<HTMLSelectElement>('select');
      if (!select) {
        throw new Error('No type filter.');
      }
      select.value = 'WAREHOUSE_OPERATOR';
      select.dispatchEvent(new Event('change'));
      await settle();
      const request = await answer([]);

      expect(TestBed.inject(Router).url).toBe(
        '/organizations?type=WAREHOUSE_OPERATOR',
      );
      expect(request.request.params.get('type')).toBe('WAREHOUSE_OPERATOR');
      expect(request.request.params.get('page')).toBe('1');
    });

    it('pages through the results', async () => {
      await open();
      await answer([acme, globex], 1, 45);

      expect(text('.summary')).toBe('45 tổ chức');
      expect(text('.page-info')).toBe('Trang 1 / 3');
      expect(buttonNamed('Trang trước')?.getAttribute('aria-disabled')).toBe(
        'true',
      );
      expect(buttonNamed('Trang sau')?.hasAttribute('aria-disabled')).toBe(
        false,
      );

      buttonNamed('Trang sau')?.click();
      await settle();
      const second = await answer([acme], 2, 45);
      expect(second.request.params.get('page')).toBe('2');
      expect(TestBed.inject(Router).url).toBe('/organizations?page=2');

      buttonNamed('Trang trước')?.click();
      await settle();
      await answer([acme, globex], 1, 45);
      expect(TestBed.inject(Router).url).toBe('/organizations');
    });

    it('hides the pager when everything fits on one page', async () => {
      await open();
      await answer([acme, globex]);

      expect(el().querySelector('.pager')).toBeNull();
    });

    it('cancels the previous request when the query changes', async () => {
      await open();
      const first = await listRequest();

      await harness.navigateByUrl('/organizations?type=SHIPPER');
      await settle();

      expect(first.cancelled).toBe(true);
      await answer([globex]);
      expect(row('org-globex')).not.toBeNull();
    });
  });

  describe('empty states', () => {
    it('invites a user without organizations to create one', async () => {
      await open('/organizations', []);
      await answer([]);

      expect(text('fp-ui-empty-state h2')).toBe('Bạn chưa thuộc tổ chức nào');
      expect(
        el().querySelector('fp-ui-empty-state a')?.getAttribute('href'),
      ).toBe('/organizations/new');
      expect(el().querySelector('table')).toBeNull();
      expect(el().querySelector('.summary')).toBeNull();
      // Nothing to filter.
      expect(el().querySelector('select')).toBeNull();
    });

    it('offers to clear a filter that matches nothing', async () => {
      await open('/organizations?type=WAREHOUSE_OPERATOR');
      await answer([]);

      expect(text('fp-ui-empty-state h2')).toBe(
        'Không có tổ chức thuộc loại này',
      );
      buttonNamed('Xem tất cả')?.click();
      await settle();
      await answer([acme]);

      expect(TestBed.inject(Router).url).toBe('/organizations');
      expect(row('org-acme')).not.toBeNull();
    });

    it('leads back to the first page from a page past the end', async () => {
      await open('/organizations?page=9');
      await answer([], 9, 21);

      expect(text('fp-ui-empty-state h2')).toBe(
        'Trang này không có tổ chức nào',
      );
      buttonNamed('Về trang đầu')?.click();
      await settle();
      await answer([acme]);

      expect(TestBed.inject(Router).url).toBe('/organizations');
    });
  });

  describe('errors', () => {
    it('offers a retry with the trace id after a server error', async () => {
      await open();
      await fail(503);

      expect(text('fp-ui-error-state h2')).toBe(
        'Không tải được danh sách tổ chức',
      );
      expect(text('fp-ui-error-state')).toContain('Hệ thống đang gặp sự cố');
      expect(text('.trace')).toBe('Mã tham chiếu: trace-7');
      expect(el().textContent).not.toContain('Not for users.');

      buttonNamed('Thử lại')?.click();
      await settle();
      await answer([acme]);
      expect(row('org-acme')).not.toBeNull();
      expect(el().querySelector('fp-ui-error-state')).toBeNull();
    });

    it('offers a retry after a network failure', async () => {
      await open();
      const request = await listRequest();
      request.error(new ProgressEvent('error'));
      await settle();

      expect(text('fp-ui-error-state')).toContain('Không thể kết nối');
      buttonNamed('Thử lại')?.click();
      await settle();
      await answer([acme]);
      expect(row('org-acme')).not.toBeNull();
    });

    it('explains a rate limit with Retry-After and retries', async () => {
      await open();
      await fail(429, { 'Retry-After': '30' });

      expect(text('fp-ui-error-state')).toContain('30');
      buttonNamed('Thử lại')?.click();
      await settle();
      await answer([acme]);
      expect(row('org-acme')).not.toBeNull();
    });

    it('offers no retry for a request the API rejected as invalid', async () => {
      await open();
      await fail(400);

      expect(text('fp-ui-error-state h2')).toBe(
        'Không tải được danh sách tổ chức',
      );
      expect(buttonNamed('Thử lại')).toBeUndefined();
    });
  });

  describe('loading over a shown page', () => {
    async function onSecondPageRequest() {
      await open();
      await answer([acme, globex], 1, 45);
      const next = buttonNamed('Trang sau');
      next?.focus();
      next?.click();
      await settle();
      return listRequest();
    }

    it('keeps the table and pager, marked busy, while the next page loads', async () => {
      const pending = await onSecondPageRequest();

      expect(el().querySelector('fp-ui-loading-state')).toBeNull();
      expect(row('org-acme')).not.toBeNull();
      expect(el().querySelector('.results')?.getAttribute('aria-busy')).toBe(
        'true',
      );
      expect(text('.summary')).toBe('45 tổ chức');
      for (const name of ['Trang trước', 'Trang sau']) {
        expect(buttonNamed(name)?.getAttribute('aria-disabled')).toBe('true');
      }

      pending.flush(aPage([globex], 2, 20, 45));
      await settle();
      expect(row('org-acme')).toBeNull();
      expect(row('org-globex')).not.toBeNull();
      expect(el().querySelector('.results')?.hasAttribute('aria-busy')).toBe(
        false,
      );
      expect(text('.page-info')).toBe('Trang 2 / 3');
    });

    it('keeps keyboard focus on the pager button across the page change', async () => {
      const pending = await onSecondPageRequest();
      const focused = document.activeElement;
      expect(focused?.textContent?.trim()).toBe('Trang sau');

      pending.flush(aPage([globex], 2, 20, 45));
      await settle();
      expect(document.activeElement).toBe(focused);
      expect(focused?.isConnected).toBe(true);
    });

    it('keeps focus on a button that stops applying (the last page)', async () => {
      await open('/organizations?page=2');
      await answer([acme], 2, 45);
      const next = buttonNamed('Trang sau');
      next?.focus();
      next?.click();
      await settle();
      await answer([globex], 3, 45);

      expect(document.activeElement).toBe(next);
      expect(next?.getAttribute('aria-disabled')).toBe('true');
    });

    it('ignores pager clicks while a page is loading', async () => {
      const pending = await onSecondPageRequest();

      buttonNamed('Trang sau')?.click();
      buttonNamed('Trang trước')?.click();
      await settle();

      expect(TestBed.inject(Router).url).toBe('/organizations?page=2');
      expect(backend.match(isListRequest)).toHaveLength(0);
      expect(pending.cancelled).toBe(false);
      pending.flush(aPage([globex], 2, 20, 45));
      await settle();
    });

    it('ignores the disabled previous button on the first page', async () => {
      await open();
      await answer([acme, globex], 1, 45);

      buttonNamed('Trang trước')?.click();
      await settle();

      expect(TestBed.inject(Router).url).toBe('/organizations');
    });

    it('keeps the filter select in place while a new filter loads', async () => {
      await open();
      await answer([acme, globex]);
      const select = el().querySelector<HTMLSelectElement>('select');
      if (!select) {
        throw new Error('No type filter.');
      }
      select.focus();
      select.value = 'SHIPPER';
      select.dispatchEvent(new Event('change'));
      await settle();

      const pending = await listRequest();
      expect(el().querySelector('select')).toBe(select);
      expect(el().querySelector('.results')?.getAttribute('aria-busy')).toBe(
        'true',
      );
      pending.flush(aPage([globex]));
      await settle();
      expect(document.activeElement).toBe(select);
      expect(row('org-globex')).not.toBeNull();
    });

    it('shows an error in place of the kept result when the next page fails', async () => {
      const pending = await onSecondPageRequest();
      pending.flush(
        { status: 503, title: 'Problem', traceId: 'trace-8' },
        { status: 503, statusText: 'Error' },
      );
      await settle();

      expect(row('org-acme')).toBeNull();
      expect(el().querySelector('.pager')).toBeNull();
      expect(text('fp-ui-error-state h2')).toBe(
        'Không tải được danh sách tổ chức',
      );
      // A retry after a failure starts from the plain loading state.
      buttonNamed('Thử lại')?.click();
      await settle();
      expect(text('fp-ui-loading-state')).toContain('Đang tải');
      await answer([globex], 2, 45);
      expect(row('org-globex')).not.toBeNull();
    });
  });

  describe('sign-out', () => {
    it('clears the organizations at once, before the logout request returns', async () => {
      await open();
      await answer([acme, globex], 1, 45);
      expect(row('org-acme')).not.toBeNull();

      const signedOut = TestBed.inject(AuthSession).signOut({
        navigate: false,
      });
      await settle();

      // The logout request is still in flight.
      expect(el().querySelector('table')).toBeNull();
      expect(el().querySelector('.pager')).toBeNull();
      expect(el().querySelector('.summary')).toBeNull();
      expect(el().textContent).not.toContain('Acme Logistics');
      expect(el().querySelector('fp-ui-loading-state')).toBeNull();
      expect(el().querySelector('fp-ui-error-state')).toBeNull();

      await respondToLogout();
      await signedOut;
      await settle();
      expect(el().querySelector('table')).toBeNull();
    });

    it('cancels the pending request so its answer cannot restore the list', async () => {
      await open();
      const pending = await listRequest();

      const signedOut = TestBed.inject(AuthSession).signOut({
        navigate: false,
      });
      await settle();

      expect(pending.cancelled).toBe(true);
      expect(el().querySelector('fp-ui-loading-state')).toBeNull();
      await respondToLogout();
      await signedOut;
      await settle();
      expect(el().querySelector('table')).toBeNull();
      expect(el().textContent).not.toContain('Acme Logistics');
    });

    it('does not carry the previous user’s list into the next sign-in', async () => {
      await open();
      await answer([acme]);
      const signedOut = TestBed.inject(AuthSession).signOut({
        navigate: false,
      });
      await respondToLogout();
      await signedOut;

      await signInForTest(
        aUser({ id: '0193a8c0-0000-7000-8000-0000000000a7' }),
      );
      await respondWithOrganizations([globex]);
      await settle();

      expect(row('org-acme')).toBeNull();
      expect(el().querySelector('.results')).toBeNull();
      expect(text('fp-ui-loading-state')).toContain('Đang tải');
      await answer([globex]);
      expect(row('org-globex')).not.toBeNull();
    });
  });

  describe('change of signed-in user', () => {
    it('drops the request in flight and loads the new user’s list', async () => {
      await open();
      const pending = await listRequest();

      await signInForTest(
        aUser({ id: '0193a8c0-0000-7000-8000-0000000000a7' }),
      );
      await respondWithOrganizations([globex]);
      await settle();

      expect(pending.cancelled).toBe(true);
      await answer([globex]);
      expect(row('org-globex')).not.toBeNull();
      expect(row('org-acme')).toBeNull();
    });

    it('never shows the previous user’s organizations while the new list loads', async () => {
      await open();
      await answer([acme]);
      expect(row('org-acme')).not.toBeNull();

      await signInForTest(
        aUser({ id: '0193a8c0-0000-7000-8000-0000000000a7' }),
      );
      await respondWithOrganizations([globex]);
      await settle();

      expect(row('org-acme')).toBeNull();
      expect(text('fp-ui-loading-state')).toContain('Đang tải');
      await answer([globex]);
    });
  });
});
