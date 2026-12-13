import { HttpRequest } from '@angular/common/http';
import {
  HttpTestingController,
  TestRequest,
} from '@angular/common/http/testing';
import { Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { AuthSession } from '@freight-platform/auth';
import {
  provideAuthTesting,
  respondToLogout,
  signInForTest,
} from '@freight-platform/auth/testing';
import { VehicleOwnership } from '@freight-platform/models';
import {
  aPage,
  aUser,
  aVehicleOwnership,
} from '@freight-platform/models/testing';
import { VehicleOwnershipPanel } from './vehicle-ownership-panel';

const ID = '0193a8c0-0000-7000-8000-0000000000f1';
const OTHER_ID = '0193a8c0-0000-7000-8000-0000000000f2';
const OWNER = '0193a8c0-0000-7000-8000-0000000000a1';
const ORG = '0193a8c0-0000-7000-8000-0000000000c1';
const DOC = '0193a8c0-0000-7000-8000-0000000000d1';

const verified = aVehicleOwnership({
  id: '0193a8c0-0000-7000-8000-0000000000b2',
  status: 'VERIFIED',
  ownershipStartDate: '2026-01-01',
  verifiedAt: '2026-01-03T09:30:00+00:00',
  verifiedByUserId: '0193a8c0-0000-7000-8000-0000000000e1',
});

@Component({
  imports: [VehicleOwnershipPanel],
  template: `
    @if (shown()) {
      <fp-vehicle-ownership-panel
        [vehicleId]="vehicleId()"
        [(historyPage)]="page"
      />
    }
  `,
})
class Host {
  readonly vehicleId = signal(ID);
  readonly page = signal(1);
  readonly shown = signal(true);
}

const isCurrent = (id: string) => (request: HttpRequest<unknown>) =>
  request.method === 'GET' &&
  request.url === `/api/vehicles/${id}/ownerships/current`;
const isHistory = (id: string) => (request: HttpRequest<unknown>) =>
  request.method === 'GET' && request.url === `/api/vehicles/${id}/ownerships`;

describe('VehicleOwnershipPanel', () => {
  let fixture: ComponentFixture<Host>;
  let backend: HttpTestingController;

  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({ providers: [provideAuthTesting()] });
    backend = TestBed.inject(HttpTestingController);
  });

  afterEach(() => backend.verify());

  const el = () => fixture.nativeElement as HTMLElement;
  const squash = (value: string | null | undefined) =>
    (value ?? '').replace(/\s+/g, ' ').trim();
  const currentCard = () =>
    el().querySelector<HTMLElement>('[data-section="current-ownership"]');
  const historyCard = () =>
    el().querySelector<HTMLElement>('[data-section="ownership-history"]');
  const fieldsOf = (root: Element | null) =>
    Object.fromEntries(
      Array.from(root?.querySelectorAll('.field') ?? []).map((field) => [
        squash(field.querySelector('dt')?.textContent),
        squash(field.querySelector('dd')?.textContent),
      ]),
    );
  const records = () =>
    Array.from(historyCard()?.querySelectorAll('.record') ?? []);
  const button = (root: Element | null, name: string) =>
    Array.from(root?.querySelectorAll('button') ?? []).find(
      (b) => squash(b.textContent) === name,
    ) as HTMLButtonElement | undefined;

  async function settle() {
    for (let i = 0; i < 3; i++) {
      await new Promise((resolve) => setTimeout(resolve));
      fixture.detectChanges();
      await fixture.whenStable();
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

  const currentRequest = (id = ID) =>
    pending(isCurrent(id), 'The current ownership');
  const historyRequest = (id = ID) =>
    pending(isHistory(id), 'The ownership history');

  function reject(
    request: TestRequest,
    status: number,
    body: object | null = { status, traceId: 'trace-9' },
  ) {
    request.flush(body, { status, statusText: 'Error' });
  }

  async function open() {
    await signInForTest(aUser({ id: OWNER }));
    fixture = TestBed.createComponent(Host);
    await settle();
  }

  /** Opens the panel and answers both reads. */
  async function openWith(
    current: VehicleOwnership | null,
    history: readonly VehicleOwnership[] = current ? [current] : [],
  ) {
    await open();
    const currentReq = await currentRequest();
    if (current) {
      currentReq.flush(current);
    } else {
      reject(currentReq, 404, {
        status: 404,
        errorCode: 'Ownership.NoVerifiedOwner',
      });
    }
    (await historyRequest()).flush(aPage(history, 1, 20));
    await settle();
  }

  describe('current ownership', () => {
    it('shows the verified owner by type and id, with dates', async () => {
      await openWith(verified);

      expect(currentCard()?.querySelector('h2')?.textContent).toContain(
        'Chủ sở hữu hiện tại',
      );
      expect(
        squash(currentCard()?.querySelector('.verified')?.textContent),
      ).toBe('Đã xác minh');
      const fields = fieldsOf(currentCard());
      expect(fields['Loại chủ sở hữu']).toBe('Cá nhân');
      expect(fields['Mã người dùng']).toBe(OWNER);
      expect(fields['Hình thức']).toBe('Đăng ký xe');
      // A date-only value: the day itself, never shifted by a time zone.
      expect(fields['Sở hữu từ ngày']).toBe('1 thg 1, 2026');
      expect(fields['Xác minh lúc']).toBeTruthy();
      // No names: the API returns ids only.
      expect(fields['Mã tổ chức']).toBeUndefined();
      // No supporting document was given: nothing is shown for it.
      expect(fields['Mã giấy tờ chứng minh']).toBeUndefined();
    });

    it('shows an organization owner by its id, and the document when given', async () => {
      await openWith(
        aVehicleOwnership({
          ...verified,
          ownerType: 'ORGANIZATION',
          ownerUserId: null,
          ownerOrganizationId: ORG,
          supportingDocumentId: DOC,
        }),
      );

      const fields = fieldsOf(currentCard());
      expect(fields['Loại chủ sở hữu']).toBe('Tổ chức');
      expect(fields['Mã tổ chức']).toBe(ORG);
      expect(fields['Mã người dùng']).toBeUndefined();
      expect(fields['Mã giấy tờ chứng minh']).toBe(DOC);
      // Ids are shown as code (wrapping anywhere on narrow screens).
      expect(
        Array.from(currentCard()?.querySelectorAll('code') ?? []).map(
          (c) => c.textContent,
        ),
      ).toEqual([ORG, DOC]);
    });

    it('says there is no verified owner on 404 Ownership.NoVerifiedOwner', async () => {
      await openWith(null);

      expect(squash(currentCard()?.textContent)).toContain(
        'Chưa có chủ sở hữu được xác minh.',
      );
      expect(currentCard()?.querySelector('fp-ui-error-state')).toBeNull();
    });

    it('treats any other 404 as a failure, not as no owner', async () => {
      await open();
      reject(await currentRequest(), 404, {
        status: 404,
        errorCode: 'Vehicle.NotFound',
      });
      (await historyRequest()).flush(aPage([], 1, 20));
      await settle();

      expect(squash(currentCard()?.textContent)).not.toContain(
        'Chưa có chủ sở hữu được xác minh.',
      );
      expect(currentCard()?.querySelector('fp-ui-error-state')).not.toBeNull();
      expect(squash(currentCard()?.textContent)).toContain(
        'Không tìm thấy phương tiện',
      );
    });

    it('explains a refusal (403) without hiding the history', async () => {
      await open();
      reject(await currentRequest(), 403);
      (await historyRequest()).flush(aPage([verified], 1, 20));
      await settle();

      expect(squash(currentCard()?.textContent)).toContain(
        'Không có quyền xem chủ sở hữu',
      );
      expect(records()).toHaveLength(1);
    });

    it('shows a server error with its trace id, and retries once on request', async () => {
      await open();
      reject(await currentRequest(), 500);
      (await historyRequest()).flush(aPage([], 1, 20));
      await settle();

      expect(squash(currentCard()?.textContent)).toContain(
        'Không tải được thông tin chủ sở hữu',
      );
      expect(squash(currentCard()?.querySelector('.trace')?.textContent)).toBe(
        'Mã tham chiếu: trace-9',
      );
      const retry = button(currentCard(), 'Thử lại');
      retry?.click();
      retry?.click();
      await settle();

      // One request only, and the history was not asked again.
      (await currentRequest()).flush(verified);
      await settle();
      expect(fieldsOf(currentCard())['Mã người dùng']).toBe(OWNER);
    });

    it('handles a network failure the same way', async () => {
      await open();
      (await currentRequest()).error(new ProgressEvent('error'));
      (await historyRequest()).flush(aPage([], 1, 20));
      await settle();

      expect(currentCard()?.querySelector('fp-ui-error-state')).not.toBeNull();
      expect(button(currentCard(), 'Thử lại')).toBeTruthy();
      button(currentCard(), 'Thử lại')?.click();
      await settle();
      (await currentRequest()).flush(verified);
      await settle();
    });
  });

  describe('ownership history', () => {
    it('asks for page 1 with no needless parameters', async () => {
      await open();
      (await currentRequest()).flush(verified);
      const history = await historyRequest();

      expect(history.request.params.keys()).toEqual([]);
      history.flush(aPage([verified], 1, 20));
      await settle();
    });

    it('lists every record as returned, with labels and dates', async () => {
      const ended = aVehicleOwnership({
        id: '0193a8c0-0000-7000-8000-0000000000b3',
        status: 'ENDED',
        ownershipStartDate: '2025-03-15',
        ownershipEndDate: '2025-12-31',
        verifiedAt: '2025-03-16T00:00:00+00:00',
        createdAt: '2025-03-15T10:00:00+00:00',
      });
      const rejected = aVehicleOwnership({
        id: '0193a8c0-0000-7000-8000-0000000000b4',
        status: 'REJECTED',
        claimType: 'TRANSFER',
        ownerType: 'ORGANIZATION',
        ownerUserId: null,
        ownerOrganizationId: ORG,
        verifiedAt: '2025-02-02T00:00:00+00:00',
        rejectionReason: 'Giấy tờ không khớp',
        supportingDocumentId: DOC,
      });
      const cancelled = aVehicleOwnership({
        id: '0193a8c0-0000-7000-8000-0000000000b5',
        status: 'CANCELLED',
      });
      const pendingClaim = aVehicleOwnership({
        id: '0193a8c0-0000-7000-8000-0000000000b6',
      });
      await openWith(verified, [
        pendingClaim,
        verified,
        ended,
        rejected,
        cancelled,
      ]);

      // In the API's order (newest first): never reordered.
      expect(
        records().map((r) =>
          squash(r.querySelector('fp-ui-status-tag')?.textContent),
        ),
      ).toEqual([
        'Chờ xác minh',
        'Đã xác minh',
        'Đã kết thúc',
        'Bị từ chối',
        'Đã hủy',
      ]);
      const endedFields = fieldsOf(records()[2]);
      expect(endedFields['Từ ngày']).toBe('15 thg 3, 2025');
      expect(endedFields['Đến ngày']).toBe('31 thg 12, 2025');
      expect(endedFields['Tạo lúc']).toBeTruthy();

      const rejectedRecord = records()[3];
      expect(
        squash(rejectedRecord.querySelector('.claim-type')?.textContent),
      ).toBe('Chuyển nhượng');
      const rejectedFields = fieldsOf(rejectedRecord);
      expect(rejectedFields['Loại chủ sở hữu']).toBe('Tổ chức');
      expect(rejectedFields['Mã tổ chức']).toBe(ORG);
      expect(rejectedFields['Lý do từ chối']).toBe('Giấy tờ không khớp');
      expect(rejectedFields['Từ chối lúc']).toBeTruthy();
      expect(rejectedFields['Mã giấy tờ chứng minh']).toBe(DOC);

      // Unset values are left out rather than shown blank.
      expect(fieldsOf(records()[0])['Đến ngày']).toBeUndefined();
      expect(fieldsOf(records()[0])['Lý do từ chối']).toBeUndefined();
    });

    it('shows a status it has no label for as it is', async () => {
      await openWith(verified, [
        aVehicleOwnership({
          status: 'DISPUTED' as VehicleOwnership['status'],
        }),
      ]);

      expect(
        squash(records()[0].querySelector('fp-ui-status-tag')?.textContent),
      ).toBe('DISPUTED');
    });

    it('says when there is no history', async () => {
      await openWith(null, []);

      expect(squash(historyCard()?.textContent)).toContain(
        'Chưa có lịch sử sở hữu',
      );
      expect(historyCard()?.querySelector('.pager')).toBeNull();
    });

    it('hides only the history on 403 (an operator), quietly', async () => {
      await open();
      (await currentRequest()).flush(verified);
      reject(await historyRequest(), 403);
      await settle();

      expect(historyCard()).toBeNull();
      expect(el().querySelector('fp-ui-error-state')).toBeNull();
      expect(el().textContent).not.toContain('Lịch sử sở hữu');
      // The current ownership stays.
      expect(fieldsOf(currentCard())['Mã người dùng']).toBe(OWNER);
    });

    it('loads the two independently', async () => {
      await open();
      const history = await historyRequest();
      (await currentRequest()).flush(verified);
      await settle();

      expect(fieldsOf(currentCard())['Mã người dùng']).toBe(OWNER);
      expect(squash(historyCard()?.textContent)).toContain(
        'Đang tải lịch sử sở hữu',
      );
      history.flush(aPage([verified], 1, 20));
      await settle();
      expect(records()).toHaveLength(1);
    });

    it('shows a failure with its trace id and retries once on request', async () => {
      await open();
      (await currentRequest()).flush(verified);
      reject(await historyRequest(), 503);
      await settle();

      expect(squash(historyCard()?.textContent)).toContain(
        'Không tải được lịch sử sở hữu',
      );
      expect(squash(historyCard()?.querySelector('.trace')?.textContent)).toBe(
        'Mã tham chiếu: trace-9',
      );
      const retry = button(historyCard(), 'Thử lại');
      retry?.click();
      retry?.click();
      await settle();

      (await historyRequest()).flush(aPage([verified], 1, 20));
      await settle();
      expect(records()).toHaveLength(1);
    });

    it('explains rate limiting (429) with a retry', async () => {
      await open();
      (await currentRequest()).flush(verified);
      reject(await historyRequest(), 429);
      await settle();

      expect(historyCard()?.querySelector('fp-ui-error-state')).not.toBeNull();
      button(historyCard(), 'Thử lại')?.click();
      await settle();
      (await historyRequest()).flush(aPage([], 1, 20));
      await settle();
    });
  });

  describe('history pagination', () => {
    const many = (page: number) =>
      Array.from({ length: page === 3 ? 5 : 20 }, (_, i) =>
        aVehicleOwnership({
          id: `0193a8c0-0000-7000-8000-0000000${page}${String(i).padStart(4, '0')}`,
          status: 'CANCELLED',
        }),
      );

    async function openPaged() {
      await open();
      (await currentRequest()).flush(verified);
      (await historyRequest()).flush(aPage(many(1), 1, 20, 45));
      await settle();
    }
    const pager = () => historyCard()?.querySelector('.pager') ?? null;

    it('pages on the server, keeping the page shown while the next loads', async () => {
      await openPaged();

      expect(squash(pager()?.querySelector('.page-info')?.textContent)).toBe(
        'Trang 1 / 3',
      );
      expect(
        button(pager(), 'Trang trước')?.getAttribute('aria-disabled'),
      ).toBe('true');
      button(pager(), 'Trang sau')?.click();
      await settle();

      const next = await historyRequest();
      expect(next.request.params.get('page')).toBe('2');
      // The default page size is not sent.
      expect(next.request.params.has('pageSize')).toBe(false);
      expect(fixture.componentInstance.page()).toBe(2);
      // The previous records stay, marked busy; the pager waits.
      expect(records()).toHaveLength(20);
      expect(
        historyCard()?.querySelector('.results')?.getAttribute('aria-busy'),
      ).toBe('true');
      expect(button(pager(), 'Trang sau')?.getAttribute('aria-disabled')).toBe(
        'true',
      );
      button(pager(), 'Trang sau')?.click();
      await settle();
      expect(backend.match(isHistory(ID))).toHaveLength(0);

      next.flush(aPage(many(2), 2, 20, 45));
      await settle();
      expect(squash(pager()?.querySelector('.page-info')?.textContent)).toBe(
        'Trang 2 / 3',
      );
      expect(
        historyCard()?.querySelector('.results')?.hasAttribute('aria-busy'),
      ).toBe(false);

      button(pager(), 'Trang trước')?.click();
      await settle();
      const back = await historyRequest();
      expect(back.request.params.keys()).toEqual([]);
      back.flush(aPage(many(1), 1, 20, 45));
      await settle();
    });

    it('starts on the page it is given (kept by the detail page)', async () => {
      await signInForTest(aUser({ id: OWNER }));
      fixture = TestBed.createComponent(Host);
      fixture.componentInstance.page.set(3);
      await settle();
      (await currentRequest()).flush(verified);
      const history = await historyRequest();

      expect(history.request.params.get('page')).toBe('3');
      history.flush(aPage(many(3), 3, 20, 45));
      await settle();
      expect(records()).toHaveLength(5);
    });

    it('offers the first page when the page is past the last one', async () => {
      await signInForTest(aUser({ id: OWNER }));
      fixture = TestBed.createComponent(Host);
      fixture.componentInstance.page.set(4);
      await settle();
      (await currentRequest()).flush(verified);
      (await historyRequest()).flush(aPage([], 4, 20, 45));
      await settle();

      expect(squash(historyCard()?.textContent)).toContain(
        'Trang này không còn bản ghi nào.',
      );
      button(historyCard(), 'Về trang đầu')?.click();
      await settle();
      const first = await historyRequest();
      expect(first.request.params.keys()).toEqual([]);
      first.flush(aPage(many(1), 1, 20, 45));
      await settle();
      expect(records()).toHaveLength(20);
    });
  });

  describe('lifecycle', () => {
    it('cancels both reads of the previous vehicle and loads the next', async () => {
      await open();
      const oldCurrent = await currentRequest();
      const oldHistory = await historyRequest();

      fixture.componentInstance.vehicleId.set(OTHER_ID);
      await settle();

      expect(oldCurrent.cancelled).toBe(true);
      expect(oldHistory.cancelled).toBe(true);
      (await currentRequest(OTHER_ID)).flush(
        aVehicleOwnership({
          ...verified,
          vehicleId: OTHER_ID,
          ownerUserId: ORG,
        }),
      );
      (await historyRequest(OTHER_ID)).flush(aPage([], 1, 20));
      await settle();
      expect(fieldsOf(currentCard())['Mã người dùng']).toBe(ORG);
    });

    it('drops what it showed when another vehicle loads', async () => {
      await openWith(verified);

      fixture.componentInstance.vehicleId.set(OTHER_ID);
      await settle();

      expect(el().textContent).not.toContain(OWNER);
      expect(squash(currentCard()?.textContent)).toContain('Đang tải');
      (await currentRequest(OTHER_ID)).flush(verified);
      (await historyRequest(OTHER_ID)).flush(aPage([], 1, 20));
      await settle();
    });

    it('clears what it showed at once on sign-out', async () => {
      await openWith(verified);

      const signedOut = TestBed.inject(AuthSession).signOut({
        navigate: false,
      });
      await settle();

      expect(el().textContent).not.toContain(OWNER);
      expect(records()).toHaveLength(0);
      await respondToLogout();
      await signedOut;
    });

    it('cancels what is pending on sign-out', async () => {
      await open();
      const current = await currentRequest();
      const history = await historyRequest();

      const signedOut = TestBed.inject(AuthSession).signOut({
        navigate: false,
      });
      await settle();

      expect(current.cancelled).toBe(true);
      expect(history.cancelled).toBe(true);
      await respondToLogout();
      await signedOut;
    });

    it('never shows the previous user’s ownership to the next one', async () => {
      await openWith(verified);

      await signInForTest(
        aUser({ id: '0193a8c0-0000-7000-8000-0000000000a7' }),
      );
      await settle();

      expect(el().textContent).not.toContain(OWNER);
      expect(squash(currentCard()?.textContent)).toContain('Đang tải');
      (await currentRequest()).flush(
        aVehicleOwnership({ ...verified, ownerUserId: ORG }),
      );
      reject(await historyRequest(), 403);
      await settle();
      expect(fieldsOf(currentCard())['Mã người dùng']).toBe(ORG);
      expect(historyCard()).toBeNull();
    });

    it('shows the history again for a user allowed to read it', async () => {
      await open();
      (await currentRequest()).flush(verified);
      reject(await historyRequest(), 403);
      await settle();
      expect(historyCard()).toBeNull();

      await signInForTest(
        aUser({ id: '0193a8c0-0000-7000-8000-0000000000a7' }),
      );
      await settle();
      (await currentRequest()).flush(verified);
      (await historyRequest()).flush(aPage([verified], 1, 20));
      await settle();
      expect(records()).toHaveLength(1);
    });

    it('cancels what is pending when the panel goes away', async () => {
      await open();
      const current = await currentRequest();
      const history = await historyRequest();

      fixture.componentInstance.shown.set(false);
      await settle();

      expect(current.cancelled).toBe(true);
      expect(history.cancelled).toBe(true);
    });
  });
});
