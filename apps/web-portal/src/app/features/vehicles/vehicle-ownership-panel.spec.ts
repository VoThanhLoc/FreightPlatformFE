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
  respondTo,
  respondToLogout,
  signInForTest,
} from '@freight-platform/auth/testing';
import { VehicleOwnership } from '@freight-platform/models';
import {
  aPage,
  aUser,
  aVehicleOwnership,
  someTokens,
} from '@freight-platform/models/testing';
import {
  VehicleOwnershipClaimNotice,
  VehicleOwnershipClaimOutcome,
} from './vehicle-ownership-claim';
import { VehicleOwnershipPanel } from './vehicle-ownership-panel';
import { utcToday } from './vehicle-specification';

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
        [claimAllowed]="claimAllowed()"
        [withdrawAllowed]="withdrawAllowed()"
        [claimNotice]="claimNotice()"
        (claimSettled)="settled.push($event)"
        (claimBusy)="busy.push($event)"
        [reconciling]="reconciling()"
        (reconcileRequested)="reconcileRequests = reconcileRequests + 1"
        (reconciled)="reconciledCount = reconciledCount + 1"
      />
    }
  `,
})
class Host {
  readonly vehicleId = signal(ID);
  readonly page = signal(1);
  readonly shown = signal(true);
  readonly claimAllowed = signal(false);
  readonly withdrawAllowed = signal(false);
  readonly claimNotice = signal<VehicleOwnershipClaimNotice | null>(null);
  readonly settled: VehicleOwnershipClaimOutcome[] = [];
  readonly busy: boolean[] = [];
  readonly reconciling = signal(false);
  reconcileRequests = 0;
  reconciledCount = 0;
}

const isCurrent = (id: string) => (request: HttpRequest<unknown>) =>
  request.method === 'GET' &&
  request.url === `/api/vehicles/${id}/ownerships/current`;
const isHistory = (id: string) => (request: HttpRequest<unknown>) =>
  request.method === 'GET' && request.url === `/api/vehicles/${id}/ownerships`;
const isClaim = (id: string) => (request: HttpRequest<unknown>) =>
  request.method === 'POST' && request.url === `/api/vehicles/${id}/ownerships`;
const isWithdraw = (id: string) => (request: HttpRequest<unknown>) =>
  request.method === 'POST' &&
  /^\/api\/vehicles\/[^/]+\/ownerships\/[^/]+\/withdraw$/.test(request.url) &&
  request.url.startsWith(`/api/vehicles/${id}/`);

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

  async function open(claimAllowed = false, reconciling = false) {
    await signInForTest(aUser({ id: OWNER }));
    fixture = TestBed.createComponent(Host);
    fixture.componentInstance.claimAllowed.set(claimAllowed);
    fixture.componentInstance.reconciling.set(reconciling);
    await settle();
  }

  /** Opens the panel and answers both reads. */
  async function openWith(
    current: VehicleOwnership | null,
    history: readonly VehicleOwnership[] = current ? [current] : [],
    claimAllowed = false,
  ) {
    await open(claimAllowed);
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
  describe('ownership claim', () => {
    const cancelled = aVehicleOwnership({
      id: '0193a8c0-0000-7000-8000-0000000000b3',
      status: 'CANCELLED',
      ownershipStartDate: '2026-01-01',
    });
    const rejected = aVehicleOwnership({
      id: '0193a8c0-0000-7000-8000-0000000000b4',
      status: 'REJECTED',
      ownershipStartDate: '2026-02-01',
      rejectionReason: 'Thiếu giấy tờ.',
    });
    const pendingClaim = aVehicleOwnership({
      id: '0193a8c0-0000-7000-8000-0000000000b5',
      status: 'PENDING_VERIFICATION',
      ownershipStartDate: '2026-03-01',
    });
    const created = aVehicleOwnership({
      id: '0193a8c0-0000-7000-8000-0000000000b6',
      status: 'PENDING_VERIFICATION',
      ownershipStartDate: '2026-04-01',
    });

    const openButton = () =>
      el().querySelector<HTMLButtonElement>('button.claim-open');
    const form = () => el().querySelector<HTMLFormElement>('form.claim-form');
    const dateInput = () =>
      el().querySelector<HTMLInputElement>('#fp-vehicle-ownership-claim-date');
    const submitButton = () =>
      el().querySelector<HTMLButtonElement>('button.claim-submit');
    const dateError = () =>
      squash(form()?.querySelector('.field-error')?.textContent);
    const claimRequests = () => backend.match(isClaim(ID));
    const settled = () => fixture.componentInstance.settled;
    const busy = () => fixture.componentInstance.busy;
    const claimError = () =>
      squash(form()?.querySelector('.claim-error')?.textContent) || null;
    async function typeDate(date: string) {
      const input = dateInput();
      if (!input) {
        throw new Error('The claim form is not shown.');
      }
      input.value = date;
      input.dispatchEvent(new Event('input'));
      await settle();
    }

    /** No verified owner, a history without a pending claim, claim allowed. */
    async function openClaimable(
      history: readonly VehicleOwnership[] = [cancelled],
    ) {
      await openWith(null, history, true);
    }

    async function fillAndSend(date: string) {
      openButton()?.click();
      await settle();
      const input = dateInput();
      if (!input) {
        throw new Error('The claim form is not shown.');
      }
      input.value = date;
      input.dispatchEvent(new Event('input'));
      submitButton()?.click();
      await settle();
    }

    async function sendValidClaim(date = '2026-01-15') {
      await fillAndSend(date);
      return pending(isClaim(ID), 'The claim');
    }

    describe('when it is offered', () => {
      it('offers it to a caller allowed to claim, with no owner and no pending claim', async () => {
        await openClaimable([rejected, cancelled]);

        expect(squash(openButton()?.textContent)).toBe(
          'Tạo yêu cầu xác nhận quyền sở hữu',
        );
        expect(form()).toBeNull();
      });

      it('offers nothing when the vehicle answer does not allow it', async () => {
        await openWith(null, [cancelled], false);
        expect(openButton()).toBeNull();
      });

      it('offers nothing while a claim is pending in the history', async () => {
        await openClaimable([pendingClaim, cancelled]);
        expect(openButton()).toBeNull();
      });

      it('offers nothing when the vehicle has a verified owner', async () => {
        await openWith(verified, [verified], true);
        expect(openButton()).toBeNull();
      });

      it('never assumes there is no pending claim when the history is refused (403)', async () => {
        await open(true);
        reject(await currentRequest(), 404, {
          status: 404,
          errorCode: 'Ownership.NoVerifiedOwner',
        });
        reject(await historyRequest(), 403);
        await settle();
        expect(openButton()).toBeNull();
      });

      it('never assumes there is no pending claim when the history failed', async () => {
        await open(true);
        reject(await currentRequest(), 404, {
          status: 404,
          errorCode: 'Ownership.NoVerifiedOwner',
        });
        reject(await historyRequest(), 503);
        await settle();
        expect(openButton()).toBeNull();
      });

      it('offers nothing while the reads load, or when the current owner failed', async () => {
        await open(true);
        expect(openButton()).toBeNull();
        reject(await currentRequest(), 500);
        (await historyRequest()).flush(aPage([cancelled], 1, 20));
        await settle();
        expect(openButton()).toBeNull();
      });

      it('offers nothing again once a claim was created', async () => {
        await openClaimable();
        fixture.componentInstance.claimNotice.set({
          kind: 'created',
          ownership: created,
        });
        await settle();
        expect(openButton()).toBeNull();
      });
    });

    describe('the form', () => {
      it('requires a date (shown on the field)', async () => {
        await openClaimable();
        await fillAndSend('');

        expect(dateError()).toBe('Vui lòng chọn ngày bắt đầu sở hữu.');
        expect(dateInput()?.getAttribute('aria-invalid')).toBe('true');
        expect(claimRequests()).toHaveLength(0);
      });

      it('refuses a date after today in UTC, as the API does', async () => {
        await openClaimable();
        const tomorrow = new Date(Date.now() + 86_400_000)
          .toISOString()
          .slice(0, 10);
        await fillAndSend(tomorrow);

        expect(dateError()).toBe(
          'Ngày bắt đầu sở hữu không được ở tương lai (theo giờ UTC).',
        );
        expect(claimRequests()).toHaveLength(0);
      });

      it('limits the input to today (UTC) and accepts any past date (no lower bound)', async () => {
        await openClaimable();
        openButton()?.click();
        await settle();
        expect(dateInput()?.max).toBe(utcToday());

        const request = await sendValidClaim('1990-01-01');
        expect(request.request.body).toEqual({
          ownershipStartDate: '1990-01-01',
          supportingDocumentId: null,
        });
        request.flush(created, { status: 201, statusText: 'Created' });
        await settle();
      });

      it('closes without sending on Hủy', async () => {
        await openClaimable();
        openButton()?.click();
        await settle();
        const cancel = button(form(), 'Hủy');
        cancel?.click();
        await settle();
        expect(form()).toBeNull();
        expect(openButton()).not.toBeNull();
        expect(claimRequests()).toHaveLength(0);
      });
    });

    describe('sending', () => {
      it('posts the date once and reports the created claim', async () => {
        await openClaimable();
        const request = await sendValidClaim('2026-01-15');

        expect(request.request.body).toEqual({
          ownershipStartDate: '2026-01-15',
          supportingDocumentId: null,
        });
        expect(submitButton()?.disabled).toBe(true);
        expect(form()?.getAttribute('aria-busy')).toBe('true');
        expect(dateInput()?.readOnly).toBe(true);

        request.flush(created, { status: 201, statusText: 'Created' });
        await settle();
        expect(settled()).toEqual([{ kind: 'created', ownership: created }]);
        expect(form()).toBeNull();
      });

      it('never sends twice on a double click', async () => {
        await openClaimable();
        const request = await sendValidClaim();
        submitButton()?.click();
        form()?.dispatchEvent(new Event('submit'));
        await settle();

        expect(claimRequests()).toHaveLength(0); // Only the first one is pending.
        request.flush(created, { status: 201, statusText: 'Created' });
        await settle();
        expect(settled()).toHaveLength(1);
      });

      it('never shows the new pending claim as the verified owner', async () => {
        await openClaimable();
        const request = await sendValidClaim();
        request.flush(created, { status: 201, statusText: 'Created' });
        await settle();

        expect(squash(currentCard()?.textContent)).toContain(
          'Chưa có chủ sở hữu được xác minh.',
        );
        expect(currentCard()?.querySelector('.verified')).toBeNull();
      });

      it('shows the notice the detail page keeps', async () => {
        await openClaimable();
        fixture.componentInstance.claimNotice.set({
          kind: 'created',
          ownership: created,
        });
        await settle();
        expect(
          squash(currentCard()?.querySelector('.claim-notice')?.textContent),
        ).toContain('Đã tạo yêu cầu xác nhận quyền sở hữu.');
      });
    });

    describe('unknown outcome', () => {
      const unknown = {
        kind: 'unknown',
        operation: 'claim',
        traceId: null,
      } as const;
      const reconcileButton = () =>
        el().querySelector<HTMLButtonElement>('.claim-notice button.reconcile');
      const host = () => fixture.componentInstance;

      /** Opens a panel created while reconciling, with the notice unknown. */
      async function openReconciling() {
        await signInForTest(aUser({ id: OWNER }));
        fixture = TestBed.createComponent(Host);
        host().claimAllowed.set(true);
        host().claimNotice.set(unknown);
        host().reconciling.set(true);
        await settle();
      }

      async function answerNone(history: object | number) {
        reject(await currentRequest(), 404, {
          status: 404,
          errorCode: 'Ownership.NoVerifiedOwner',
        });
        const read = await historyRequest();
        if (typeof history === 'number') {
          reject(read, history);
        } else {
          read.flush(history);
        }
        await settle();
      }

      it('offers no claim while the outcome is unknown, even with nothing pending read', async () => {
        await openClaimable();
        host().claimNotice.set(unknown);
        await settle();

        expect(openButton()).toBeNull();
        expect(squash(currentCard()?.textContent)).toContain(
          'Chưa xác nhận được kết quả',
        );
      });

      it('asks the page to reconcile on Tải lại thông tin sở hữu, sending nothing', async () => {
        await openClaimable();
        host().claimNotice.set(unknown);
        await settle();

        reconcileButton()?.click();
        await settle();
        expect(host().reconcileRequests).toBe(1);
        expect(claimRequests()).toHaveLength(0);
      });

      it('reports reconciled once both reads answered, when created reconciling', async () => {
        await openReconciling();
        expect(host().reconciledCount).toBe(0);
        await answerNone(aPage([cancelled], 1, 20));
        expect(host().reconciledCount).toBe(1);
      });

      it('reports reconciled with a verified owner read too', async () => {
        await openReconciling();
        (await currentRequest()).flush(verified);
        (await historyRequest()).flush(aPage([verified], 1, 20));
        await settle();
        expect(host().reconciledCount).toBe(1);
      });

      it.each([
        ['a history refused (403)', 403],
        ['a failed history (503)', 503],
      ])('reports nothing for %s', async (_what, status) => {
        await openReconciling();
        await answerNone(status);
        expect(host().reconciledCount).toBe(0);
      });

      it('reports nothing for a failed or refused current owner', async () => {
        await openReconciling();
        reject(await currentRequest(), 500);
        (await historyRequest()).flush(aPage([cancelled], 1, 20));
        await settle();
        expect(host().reconciledCount).toBe(0);
      });

      it('never counts reads made before the reconciliation was asked for', async () => {
        await openClaimable();
        host().claimNotice.set(unknown);
        host().reconciling.set(true);
        await settle();
        expect(host().reconciledCount).toBe(0);
      });
    });

    describe('busy state', () => {
      it('tells the page when sending starts and ends', async () => {
        await openClaimable();
        openButton()?.click();
        await settle();
        expect(busy()).toEqual([]); // Editing is not sending.

        const request = await sendValidClaim();
        expect(busy()).toEqual([true]);
        request.flush(created, { status: 201, statusText: 'Created' });
        await settle();
        expect(busy()).toEqual([true, false]);
      });

      it('is no longer busy after a refusal it can be sent again from', async () => {
        await openClaimable();
        reject(await sendValidClaim(), 429);
        await settle();
        expect(busy()).toEqual([true, false]);
        expect(form()).not.toBeNull();
      });

      it('hides the form and sends nothing while the page withdraws the claim (a status change)', async () => {
        await openClaimable();
        openButton()?.click();
        await settle();
        await typeDate('2026-01-15');

        fixture.componentInstance.claimAllowed.set(false);
        await settle();
        expect(form()).toBeNull();
        expect(openButton()).toBeNull();
        expect(claimRequests()).toHaveLength(0);

        // Allowed again (the status change was cancelled): the form is back.
        fixture.componentInstance.claimAllowed.set(true);
        await settle();
        expect(dateInput()?.value).toBe('2026-01-15');
      });
    });

    describe('date errors', () => {
      it('clears the API’s 400 date error once the date is corrected', async () => {
        await openClaimable();
        reject(await sendValidClaim('2026-01-15'), 400, {
          status: 400,
          errors: { '$.ownershipStartDate': ['Invalid.'] },
        });
        await settle();
        expect(dateError()).toBe('Giá trị này không hợp lệ.');
        expect(dateInput()?.getAttribute('aria-invalid')).toBe('true');

        await typeDate('2026-01-16');
        expect(dateError()).toBe('');
        expect(dateInput()?.getAttribute('aria-invalid')).toBe('false');
        expect(
          dateInput()?.getAttribute('aria-describedby')?.split(' '),
        ).toEqual(['fp-vehicle-ownership-claim-date-hint']);
      });

      it('clears 422 Ownership.StartInFuture once the date is corrected', async () => {
        await openClaimable();
        reject(await sendValidClaim('2026-01-15'), 422, {
          status: 422,
          errorCode: 'Ownership.StartInFuture',
        });
        await settle();
        expect(dateError()).toBe(
          'Ngày bắt đầu sở hữu không được ở tương lai (theo giờ UTC).',
        );

        await typeDate('2026-01-14');
        expect(dateError()).toBe('');
      });

      it('keeps checking the date locally after a send attempt', async () => {
        await openClaimable();
        await fillAndSend('');
        expect(dateError()).toBe('Vui lòng chọn ngày bắt đầu sở hữu.');

        await typeDate('2026-01-15');
        expect(dateError()).toBe('');
        await typeDate('');
        expect(dateError()).toBe('Vui lòng chọn ngày bắt đầu sở hữu.');
        expect(claimRequests()).toHaveLength(0);
      });

      it('shows a 400 naming the date on the field only, without the general message', async () => {
        await openClaimable();
        reject(await sendValidClaim(), 400, {
          status: 400,
          errors: { OwnershipStartDate: ['Invalid.'] },
        });
        await settle();
        expect(dateError()).toBe('Giá trị này không hợp lệ.');
        expect(claimError()).toBeNull();
      });

      it('shows the general message for a 400 naming no date', async () => {
        await openClaimable();
        reject(await sendValidClaim(), 400, {
          status: 400,
          errors: { request: ['Invalid.'] },
          traceId: 'trace-4',
        });
        await settle();
        expect(dateError()).toBe('');
        expect(claimError()).toBe(
          'Dữ liệu chưa hợp lệ. Vui lòng kiểm tra lại.',
        );
        expect(squash(form()?.textContent)).toContain('trace-4');
      });
    });

    describe('failures', () => {
      it('shows a 400 field error on the date and lets the user send again', async () => {
        await openClaimable();
        reject(await sendValidClaim(), 400, {
          status: 400,
          errors: { OwnershipStartDate: ['Invalid.'] },
          traceId: 'trace-4',
        });
        await settle();

        expect(dateError()).toBe('Giá trị này không hợp lệ.');
        expect(submitButton()?.disabled).toBe(false);
        expect(settled()).toEqual([]);
      });

      it('shows 422 Ownership.StartInFuture on the date, without reloading', async () => {
        await openClaimable();
        reject(await sendValidClaim(), 422, {
          status: 422,
          errorCode: 'Ownership.StartInFuture',
        });
        await settle();

        expect(dateError()).toBe(
          'Ngày bắt đầu sở hữu không được ở tương lai (theo giờ UTC).',
        );
        expect(settled()).toEqual([]);
      });

      it.each([
        [
          422,
          'Ownership.ClaimPending',
          'Phương tiện đã có một yêu cầu xác nhận quyền sở hữu đang chờ xác minh. Yêu cầu mới chưa được tạo.',
        ],
        [
          422,
          'Ownership.AlreadyVerified',
          'Phương tiện đã có chủ sở hữu được xác minh; quyền sở hữu chỉ thay đổi được bằng chuyển nhượng. Yêu cầu chưa được tạo.',
        ],
        [
          422,
          'Vehicle.Decommissioned',
          'Phương tiện đã được thanh lý nên không thể tạo yêu cầu xác nhận quyền sở hữu.',
        ],
        [
          422,
          'Vehicle.PartyNotActive',
          'Bên quản lý phương tiện hiện không hoạt động nên không thể tạo yêu cầu xác nhận quyền sở hữu.',
        ],
        [
          403,
          'Vehicle.Forbidden',
          'Bạn không có quyền tạo yêu cầu xác nhận quyền sở hữu cho phương tiện này. Yêu cầu chưa được tạo.',
        ],
        [
          409,
          'Vehicle.ConcurrentModification',
          'Phương tiện vừa được thay đổi bởi một thao tác khác. Thông tin đã được tải lại; vui lòng kiểm tra trước khi thử lại.',
        ],
      ])(
        'reports %s %s as refused, for the page to reload',
        async (status, errorCode, message) => {
          await openClaimable();
          reject(await sendValidClaim(), status, {
            status,
            errorCode,
            traceId: 'trace-7',
          });
          await settle();

          expect(settled()).toEqual([
            {
              kind: 'rejected',
              operation: 'claim',
              message,
              traceId: 'trace-7',
            },
          ]);
          expect(form()).toBeNull();
        },
      );

      it('reports 404 as the vehicle being gone', async () => {
        await openClaimable();
        reject(await sendValidClaim(), 404, {
          status: 404,
          errorCode: 'Vehicle.NotFound',
        });
        await settle();
        expect(settled()).toEqual([{ kind: 'not-found' }]);
      });

      it('keeps the form on 429 with its wait, and sends again only on request', async () => {
        await openClaimable();
        reject(await sendValidClaim(), 429);
        await settle();

        expect(squash(form()?.querySelector('.claim-error')?.textContent)).toBe(
          'Bạn thao tác quá nhiều lần. Vui lòng thử lại sau ít phút.',
        );
        expect(claimRequests()).toHaveLength(0);
        expect(settled()).toEqual([]);

        submitButton()?.click();
        await settle();
        (await pending(isClaim(ID), 'The second claim')).flush(created, {
          status: 201,
          statusText: 'Created',
        });
        await settle();
        expect(settled()).toEqual([{ kind: 'created', ownership: created }]);
      });

      it.each([
        ['a 5xx', 503],
        ['a network failure', 0],
      ])(
        'never resends after %s: the outcome is unknown',
        async (_what, status) => {
          await openClaimable();
          const request = await sendValidClaim();
          if (status === 0) {
            request.error(new ProgressEvent('error'));
          } else {
            reject(request, status);
          }
          await settle();

          expect(settled()).toEqual([
            {
              kind: 'unknown',
              operation: 'claim',
              traceId: status === 0 ? null : 'trace-9',
            },
          ]);
          expect(form()).toBeNull();
          await new Promise((resolve) => setTimeout(resolve, 20));
          expect(claimRequests()).toHaveLength(0);
        },
      );

      it('a 401: the session is renewed and the claim sent once more (the API never took it)', async () => {
        await openClaimable();
        reject(await sendValidClaim('2026-01-15'), 401);
        await respondTo(
          '/api/auth/refresh-token',
          someTokens(aUser({ id: OWNER })),
        );

        const renewed = await pending(isClaim(ID), 'The renewed claim');
        expect(renewed.request.body).toEqual({
          ownershipStartDate: '2026-01-15',
          supportingDocumentId: null,
        });
        renewed.flush(created, { status: 201, statusText: 'Created' });
        await settle();
        expect(settled()).toEqual([{ kind: 'created', ownership: created }]);
        expect(claimRequests()).toHaveLength(0);
      });

      it('a session that cannot be renewed before sending: kept, may be sent again', async () => {
        await openClaimable();
        reject(await sendValidClaim(), 401);
        await respondTo(
          '/api/auth/refresh-token',
          { status: 503 },
          { status: 503, statusText: 'Service Unavailable' },
        );
        await settle();

        expect(form()).not.toBeNull();
        expect(squash(form()?.querySelector('.claim-error')?.textContent)).toBe(
          'Hệ thống đang gặp sự cố. Vui lòng thử lại sau.',
        );
        expect(submitButton()?.disabled).toBe(false);
        expect(settled()).toEqual([]);
        expect(claimRequests()).toHaveLength(0);
      });
    });

    describe('lifecycle', () => {
      it('drops the answer of a claim for the previous vehicle', async () => {
        await openClaimable();
        const request = await sendValidClaim();

        fixture.componentInstance.vehicleId.set(OTHER_ID);
        await settle();
        expect(request.cancelled).toBe(true);
        expect(form()).toBeNull();
        expect(settled()).toEqual([]);
        (await currentRequest(OTHER_ID)).flush(verified);
        (await historyRequest(OTHER_ID)).flush(aPage([verified], 1, 20));
        await settle();
      });

      it('reports the outcome as unknown when removed while sending (cancelling does not undo it)', async () => {
        await openClaimable();
        const request = await sendValidClaim();
        expect(busy()).toEqual([true]);

        fixture.componentInstance.shown.set(false);
        await settle();
        expect(request.cancelled).toBe(true);
        expect(settled()).toEqual([
          { kind: 'unknown', operation: 'claim', traceId: null },
        ]);
        expect(busy()).toEqual([true, false]);
        await new Promise((resolve) => setTimeout(resolve, 20));
        expect(claimRequests()).toHaveLength(0);
      });

      it('reports nothing when removed with no claim being sent', async () => {
        await openClaimable();
        openButton()?.click();
        await settle();

        fixture.componentInstance.shown.set(false);
        await settle();
        expect(settled()).toEqual([]);
        expect(busy()).toEqual([]);
      });

      it('is no longer busy after another vehicle, reporting no outcome', async () => {
        await openClaimable();
        await sendValidClaim();

        fixture.componentInstance.vehicleId.set(OTHER_ID);
        await settle();
        expect(busy()).toEqual([true, false]);
        expect(settled()).toEqual([]);
        (await currentRequest(OTHER_ID)).flush(verified);
        (await historyRequest(OTHER_ID)).flush(aPage([verified], 1, 20));
        await settle();
      });

      it('is no longer busy after another user signs in, reporting no outcome', async () => {
        await openClaimable();
        const request = await sendValidClaim();

        await signInForTest(
          aUser({ id: '0193a8c0-0000-7000-8000-0000000000a7' }),
        );
        await settle();
        expect(request.cancelled).toBe(true);
        expect(busy()).toEqual([true, false]);
        expect(settled()).toEqual([]);
        expect(form()).toBeNull();
        (await currentRequest()).flush(verified);
        (await historyRequest()).flush(aPage([verified], 1, 20));
        await settle();
      });
    });
  });

  describe('withdrawing a pending record', () => {
    const pendingClaim = aVehicleOwnership({
      id: '0193a8c0-0000-7000-8000-0000000000b5',
      claimType: 'REGISTRATION',
      status: 'PENDING_VERIFICATION',
      ownershipStartDate: '2026-03-01',
    });
    const pendingTransfer = aVehicleOwnership({
      id: '0193a8c0-0000-7000-8000-0000000000b7',
      claimType: 'TRANSFER',
      ownerType: 'ORGANIZATION',
      ownerUserId: null,
      ownerOrganizationId: ORG,
      status: 'PENDING_VERIFICATION',
      ownershipStartDate: '2026-05-01',
    });
    const rejectedClaim = aVehicleOwnership({
      id: '0193a8c0-0000-7000-8000-0000000000b4',
      status: 'REJECTED',
      ownershipStartDate: '2026-02-01',
      rejectionReason: 'Thiếu giấy tờ.',
    });
    const cancelledClaim = aVehicleOwnership({
      id: '0193a8c0-0000-7000-8000-0000000000b3',
      status: 'CANCELLED',
      ownershipStartDate: '2026-01-01',
    });
    const ended = aVehicleOwnership({
      id: '0193a8c0-0000-7000-8000-0000000000b8',
      status: 'ENDED',
      ownershipStartDate: '2025-01-01',
      ownershipEndDate: '2025-12-31',
    });
    const withdrawnClaim = { ...pendingClaim, status: 'CANCELLED' as const };

    const settled = () => fixture.componentInstance.settled;
    const busy = () => fixture.componentInstance.busy;
    const withdrawButtons = () =>
      Array.from(
        historyCard()?.querySelectorAll<HTMLButtonElement>('button.withdraw') ??
          [],
      );
    const withdrawButtonOf = (id: string) =>
      historyCard()?.querySelector<HTMLButtonElement>(
        `.record[data-ownership-id="${id}"] button.withdraw`,
      ) ?? null;
    const dialog = () =>
      document.querySelector<HTMLElement>('fp-ui-confirm-dialog .p-dialog');
    const dialogButton = (selector: '.confirm' | '.cancel') =>
      dialog()?.querySelector<HTMLButtonElement>(`button${selector}`) ?? null;
    const dialogError = () =>
      squash(dialog()?.querySelector('.withdraw-error')?.textContent) || null;
    const withdrawRequests = () => backend.match(isWithdraw(ID));
    const withdrawUrl = (ownership: VehicleOwnership) =>
      `/api/vehicles/${ID}/ownerships/${ownership.id}/withdraw`;

    /** Opens the panel with withdrawal allowed and both reads answered. */
    async function openWithdrawable(
      history: readonly VehicleOwnership[] = [pendingClaim, cancelledClaim],
      current: VehicleOwnership | null = null,
    ) {
      await signInForTest(aUser({ id: OWNER }));
      fixture = TestBed.createComponent(Host);
      fixture.componentInstance.withdrawAllowed.set(true);
      await settle();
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

    /** Asks to withdraw the record and confirms it; returns the POST. */
    async function withdraw(ownership: VehicleOwnership = pendingClaim) {
      withdrawButtonOf(ownership.id)?.click();
      await settle();
      dialogButton('.confirm')?.click();
      await settle();
      return pending(isWithdraw(ID), 'The withdrawal');
    }

    describe('when it is offered', () => {
      it('offers it on a pending REGISTRATION claim, named for the record', async () => {
        await openWithdrawable();
        expect(withdrawButtons()).toHaveLength(1);
        const button = withdrawButtonOf(pendingClaim.id);
        expect(squash(button?.textContent)).toBe('Thu hồi');
        expect(button?.getAttribute('aria-label')).toBe(
          'Thu hồi yêu cầu đăng ký xe từ ngày 1 thg 3, 2026',
        );
      });

      it('offers it on a pending TRANSFER, the verified owner staying as it is', async () => {
        await openWithdrawable([pendingTransfer, verified], verified);
        expect(withdrawButtons()).toHaveLength(1);
        expect(
          withdrawButtonOf(pendingTransfer.id)?.getAttribute('aria-label'),
        ).toBe('Thu hồi yêu cầu chuyển nhượng từ ngày 1 thg 5, 2026');
        expect(fieldsOf(currentCard())['Mã người dùng']).toBe(OWNER);
      });

      it('offers nothing when the vehicle answer does not allow it', async () => {
        await openWith(null, [pendingClaim]);
        expect(records()).toHaveLength(1);
        expect(withdrawButtons()).toHaveLength(0);
      });

      it('offers nothing on records that are not pending', async () => {
        await openWithdrawable(
          [verified, rejectedClaim, cancelledClaim, ended],
          verified,
        );
        expect(records()).toHaveLength(4);
        expect(withdrawButtons()).toHaveLength(0);
      });

      it('stops offering it as soon as the vehicle answer no longer allows it', async () => {
        await openWithdrawable();
        fixture.componentInstance.withdrawAllowed.set(false);
        await settle();
        expect(withdrawButtons()).toHaveLength(0);
      });

      it('offers nothing while an ownership change’s outcome is unknown', async () => {
        await openWithdrawable();
        fixture.componentInstance.claimNotice.set({
          kind: 'unknown',
          operation: 'withdraw',
          traceId: null,
        });
        await settle();
        expect(withdrawButtons()).toHaveLength(0);
      });

      it('offers nothing while another history page loads', async () => {
        await openWithdrawable();
        fixture.componentInstance.page.set(2);
        await settle();
        expect(records()).toHaveLength(2); // The page before stays shown.
        expect(withdrawButtons()).toHaveLength(0);
        (await historyRequest()).flush(aPage([], 2, 20));
        await settle();
      });
    });

    describe('confirmation', () => {
      it('asks first, naming the record by type, date and id (no names)', async () => {
        await openWithdrawable();
        withdrawButtonOf(pendingClaim.id)?.click();
        await settle();

        expect(
          squash(dialog()?.querySelector('.p-dialog-title')?.textContent),
        ).toBe('Thu hồi yêu cầu sở hữu?');
        expect(squash(dialog()?.textContent)).toContain(
          `Yêu cầu đăng ký xe từ ngày 1 thg 3, 2026 (mã ${pendingClaim.id}) sẽ chuyển sang trạng thái Đã hủy và vẫn được giữ trong lịch sử sở hữu.`,
        );
        expect(withdrawRequests()).toHaveLength(0);
        dialogButton('.cancel')?.click();
        await settle();
      });

      it('sends nothing on Hủy', async () => {
        await openWithdrawable();
        withdrawButtonOf(pendingClaim.id)?.click();
        await settle();
        dialogButton('.cancel')?.click();
        await settle();

        expect(dialog()).toBeNull();
        expect(withdrawRequests()).toHaveLength(0);
        expect(settled()).toEqual([]);
        expect(busy()).toEqual([]);
        expect(withdrawButtons()).toHaveLength(1);
      });

      it('sends nothing when the permission went away before confirming', async () => {
        await openWithdrawable();
        withdrawButtonOf(pendingClaim.id)?.click();
        await settle();
        fixture.componentInstance.withdrawAllowed.set(false);
        await settle();
        dialogButton('.confirm')?.click();
        await settle();

        expect(dialog()).toBeNull();
        expect(withdrawRequests()).toHaveLength(0);
        expect(settled()).toEqual([]);
      });
    });

    describe('sending', () => {
      it('posts no body to the record’s withdraw URL, once, and reports the record returned', async () => {
        await openWithdrawable();
        const request = await withdraw();
        expect(request.request.url).toBe(withdrawUrl(pendingClaim));
        expect(request.request.body).toBeNull();

        request.flush(withdrawnClaim);
        await settle();
        expect(settled()).toEqual([
          { kind: 'withdrawn', ownership: withdrawnClaim },
        ]);
        expect(busy()).toEqual([true, false]);
        expect(dialog()).toBeNull();
        expect(withdrawRequests()).toHaveLength(0);
      });

      it('withdraws a pending TRANSFER the same way', async () => {
        await openWithdrawable([pendingTransfer, verified], verified);
        const request = await withdraw(pendingTransfer);
        expect(request.request.url).toBe(withdrawUrl(pendingTransfer));
        const withdrawnTransfer = {
          ...pendingTransfer,
          status: 'CANCELLED' as const,
        };
        request.flush(withdrawnTransfer);
        await settle();
        expect(settled()).toEqual([
          { kind: 'withdrawn', ownership: withdrawnTransfer },
        ]);
      });

      it('never sends twice on a double click, and shows it loading', async () => {
        await openWithdrawable();
        const request = await withdraw();
        dialogButton('.confirm')?.click();
        dialogButton('.confirm')?.click();
        await settle();

        expect(withdrawRequests()).toHaveLength(0);
        expect(dialogButton('.confirm')?.disabled).toBe(true);
        expect(dialogButton('.cancel')?.disabled).toBe(true);
        const recordButton = withdrawButtonOf(pendingClaim.id);
        expect(recordButton?.disabled).toBe(true);
        expect(
          recordButton?.querySelector('.p-button-loading-icon, .pi-spin'),
        ).not.toBeNull();
        // Escape cannot close it while sending.
        dialog()?.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
        );
        await settle();
        expect(dialog()).not.toBeNull();
        request.flush(withdrawnClaim);
        await settle();
      });

      it('offers no claim while a withdrawal is being confirmed or sent', async () => {
        await openWithdrawable();
        fixture.componentInstance.claimAllowed.set(true);
        const request = await withdraw();
        expect(el().querySelector('button.claim-open')).toBeNull();
        request.flush(withdrawnClaim);
        await settle();
      });

      it('keeps the record as the history shows it until the page reloads', async () => {
        await openWithdrawable();
        (await withdraw()).flush(withdrawnClaim);
        await settle();
        // Never marked CANCELLED here: only the history the API returns does.
        expect(records()[0]?.getAttribute('data-status')).toBe(
          'PENDING_VERIFICATION',
        );
      });

      it('shows the withdrawn notice the page keeps', async () => {
        await openWithdrawable([withdrawnClaim]);
        fixture.componentInstance.claimNotice.set({
          kind: 'withdrawn',
          ownership: withdrawnClaim,
        });
        await settle();
        expect(
          squash(currentCard()?.querySelector('.claim-notice')?.textContent),
        ).toBe(
          'Đã thu hồi yêu cầu. Bản ghi được chuyển sang trạng thái Đã hủy và vẫn được giữ trong lịch sử sở hữu.',
        );
        // The record stays in the history, cancelled.
        expect(records()).toHaveLength(1);
        expect(records()[0]?.getAttribute('data-status')).toBe('CANCELLED');
        expect(squash(records()[0]?.textContent)).toContain('Đã hủy');
      });
    });

    describe('failures', () => {
      it.each([
        [
          403,
          'Vehicle.Forbidden',
          'Bạn không có quyền thu hồi yêu cầu sở hữu của phương tiện này. Yêu cầu chưa được thu hồi.',
        ],
        [
          404,
          'Ownership.NotFound',
          'Không tìm thấy bản ghi sở hữu này. Thông tin sở hữu đã được tải lại.',
        ],
        [
          409,
          'Vehicle.ConcurrentModification',
          'Phương tiện vừa được thay đổi bởi một thao tác khác. Thông tin đã được tải lại; vui lòng kiểm tra trước khi thử lại.',
        ],
        [
          422,
          'Ownership.NotPending',
          'Yêu cầu này không còn chờ xác minh nên không thể thu hồi. Thông tin sở hữu đã được tải lại.',
        ],
        [
          422,
          'Vehicle.PartyNotActive',
          'Bên quản lý phương tiện hiện không hoạt động nên không thể thu hồi yêu cầu sở hữu.',
        ],
        [
          422,
          'Vehicle.Decommissioned',
          'Phương tiện đã được thanh lý nên không thể thu hồi yêu cầu sở hữu.',
        ],
        [400, '(no code)', 'Dữ liệu chưa hợp lệ. Vui lòng kiểm tra lại.'],
      ])(
        'reports %i %s as refused, with its message, and sends nothing more',
        async (status, errorCode, message) => {
          await openWithdrawable();
          reject(await withdraw(), status, {
            status,
            errorCode: errorCode.includes('.') ? errorCode : undefined,
            traceId: 'trace-7',
          });
          await settle();

          expect(settled()).toEqual([
            {
              kind: 'rejected',
              operation: 'withdraw',
              message,
              traceId: 'trace-7',
            },
          ]);
          expect(dialog()).toBeNull();
          expect(busy()).toEqual([true, false]);
          await new Promise((resolve) => setTimeout(resolve, 20));
          expect(withdrawRequests()).toHaveLength(0);
        },
      );

      it('reports 404 Vehicle.NotFound as the vehicle being gone', async () => {
        await openWithdrawable();
        reject(await withdraw(), 404, {
          status: 404,
          errorCode: 'Vehicle.NotFound',
        });
        await settle();
        expect(settled()).toEqual([{ kind: 'not-found' }]);
        expect(dialog()).toBeNull();
      });

      it.each([
        [0, 'a network failure'],
        [500, 'a 500'],
        [503, 'a 503'],
        [418, 'an answer it does not know'],
      ])(
        'reports %i (%s) as unknown and never sends it again',
        async (status) => {
          await openWithdrawable();
          const request = await withdraw();
          if (status === 0) {
            request.error(new ProgressEvent('error'));
          } else {
            reject(request, status);
          }
          await settle();

          expect(settled()).toEqual([
            {
              kind: 'unknown',
              operation: 'withdraw',
              traceId: status === 0 ? null : 'trace-9',
            },
          ]);
          expect(dialog()).toBeNull();
          expect(busy()).toEqual([true, false]);
          await new Promise((resolve) => setTimeout(resolve, 20));
          expect(withdrawRequests()).toHaveLength(0);
        },
      );

      it('keeps the dialog on 429, and sends again only when confirmed again', async () => {
        await openWithdrawable();
        reject(await withdraw(), 429, { status: 429, traceId: 'trace-4' });
        await settle();

        expect(dialogError()).toBe(
          'Bạn thao tác quá nhiều lần. Vui lòng thử lại sau ít phút.',
        );
        expect(settled()).toEqual([]);
        expect(busy()).toEqual([true, false]);
        await new Promise((resolve) => setTimeout(resolve, 20));
        expect(withdrawRequests()).toHaveLength(0);

        dialogButton('.confirm')?.click();
        await settle();
        (await pending(isWithdraw(ID), 'The withdrawal again')).flush(
          withdrawnClaim,
        );
        await settle();
        expect(settled()).toEqual([
          { kind: 'withdrawn', ownership: withdrawnClaim },
        ]);
      });

      it('a 401: the session is renewed and the withdrawal sent once more (the API never took it)', async () => {
        await openWithdrawable();
        reject(await withdraw(), 401);
        await respondTo(
          '/api/auth/refresh-token',
          someTokens(aUser({ id: OWNER })),
        );

        const renewed = await pending(isWithdraw(ID), 'The renewed withdrawal');
        expect(renewed.request.body).toBeNull();
        renewed.flush(withdrawnClaim);
        await settle();
        expect(settled()).toEqual([
          { kind: 'withdrawn', ownership: withdrawnClaim },
        ]);
        expect(withdrawRequests()).toHaveLength(0);
      });

      it('a session that cannot be renewed before sending: kept, may be confirmed again', async () => {
        await openWithdrawable();
        reject(await withdraw(), 401);
        await respondTo(
          '/api/auth/refresh-token',
          { status: 503 },
          { status: 503, statusText: 'Service Unavailable' },
        );
        await settle();

        expect(dialogError()).toBe(
          'Hệ thống đang gặp sự cố. Vui lòng thử lại sau.',
        );
        expect(dialogButton('.confirm')?.disabled).toBe(false);
        expect(settled()).toEqual([]);
        expect(withdrawRequests()).toHaveLength(0);
        dialogButton('.cancel')?.click();
        await settle();
      });
    });

    describe('lifecycle', () => {
      it('drops the withdrawal of the previous vehicle, reporting no outcome', async () => {
        await openWithdrawable();
        const request = await withdraw();

        fixture.componentInstance.vehicleId.set(OTHER_ID);
        await settle();
        expect(request.cancelled).toBe(true);
        expect(dialog()).toBeNull();
        expect(busy()).toEqual([true, false]);
        expect(settled()).toEqual([]);
        (await currentRequest(OTHER_ID)).flush(verified);
        (await historyRequest(OTHER_ID)).flush(aPage([pendingClaim], 1, 20));
        await settle();
        // The other vehicle's history: still offered only from its own answers.
        expect(withdrawButtons()).toHaveLength(1);
      });

      it('drops the withdrawal when another user signs in, reporting no outcome', async () => {
        await openWithdrawable();
        const request = await withdraw();

        await signInForTest(
          aUser({ id: '0193a8c0-0000-7000-8000-0000000000a7' }),
        );
        await settle();
        expect(request.cancelled).toBe(true);
        expect(dialog()).toBeNull();
        expect(busy()).toEqual([true, false]);
        expect(settled()).toEqual([]);
        (await currentRequest()).flush(verified);
        (await historyRequest()).flush(aPage([verified], 1, 20));
        await settle();
      });

      it('closes a confirmation of the previous vehicle without sending it', async () => {
        await openWithdrawable();
        withdrawButtonOf(pendingClaim.id)?.click();
        await settle();
        fixture.componentInstance.vehicleId.set(OTHER_ID);
        await settle();
        expect(dialog()).toBeNull();
        dialogButton('.confirm')?.click();
        (await currentRequest(OTHER_ID)).flush(verified);
        (await historyRequest(OTHER_ID)).flush(aPage([verified], 1, 20));
        await settle();
        expect(backend.match(isWithdraw(ID))).toHaveLength(0);
        expect(backend.match(isWithdraw(OTHER_ID))).toHaveLength(0);
      });

      it('reports the outcome as unknown when removed while sending (cancelling does not undo it)', async () => {
        await openWithdrawable();
        const request = await withdraw();

        fixture.componentInstance.shown.set(false);
        await settle();
        expect(request.cancelled).toBe(true);
        expect(settled()).toEqual([
          { kind: 'unknown', operation: 'withdraw', traceId: null },
        ]);
        expect(busy()).toEqual([true, false]);
        await new Promise((resolve) => setTimeout(resolve, 20));
        expect(withdrawRequests()).toHaveLength(0);
      });

      it('reports nothing when removed while only confirming', async () => {
        await openWithdrawable();
        withdrawButtonOf(pendingClaim.id)?.click();
        await settle();
        fixture.componentInstance.shown.set(false);
        await settle();
        expect(settled()).toEqual([]);
        expect(busy()).toEqual([]);
      });
    });
  });
});
