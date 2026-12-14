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
import { OrganizationLookup, UserLookup } from '@freight-platform/models';
import { aPage, aUser } from '@freight-platform/models/testing';
import {
  VehicleOperatorSelection,
  VehiclePartyRef,
} from './vehicle-agreement-operator';
import { VehicleOperatorPicker } from './vehicle-operator-picker';

const VEHICLE = '0193a8c0-0000-7000-8000-0000000000f1';
const OTHER_VEHICLE = '0193a8c0-0000-7000-8000-0000000000f2';
const ME = '0193a8c0-0000-7000-8000-0000000000a1';
const OWNER_USER = '0193a8c0-0000-7000-8000-0000000000a2';

const binh: UserLookup = {
  id: '0193a8c0-0000-7000-8000-0000000000a9',
  fullName: 'Trần Thị Bình',
};
const owner: UserLookup = { id: OWNER_USER, fullName: 'Nguyễn Văn An' };
const abc: OrganizationLookup = {
  id: '0193a8c0-0000-7000-8000-0000000000c1',
  organizationCode: 'ABC-TRANS',
  organizationName: 'Vận tải ABC',
  organizationType: 'TRANSPORT_COMPANY',
};
const abcWarehouse: OrganizationLookup = {
  id: '0193a8c0-0000-7000-8000-0000000000c2',
  organizationCode: 'ABC-KHO',
  organizationName: 'Kho bãi ABC',
  organizationType: 'WAREHOUSE_OPERATOR',
};

@Component({
  imports: [VehicleOperatorPicker],
  template: `
    <form (submit)="submits = submits + 1; $event.preventDefault()">
      @if (shown()) {
        <fp-vehicle-operator-picker
          [vehicleId]="vehicleId()"
          [owner]="owner()"
          [(selection)]="selection"
        />
      }
    </form>
  `,
})
class Host {
  readonly vehicleId = signal(VEHICLE);
  readonly owner = signal<VehiclePartyRef | null>({
    type: 'USER',
    id: OWNER_USER,
  });
  readonly selection = signal<VehicleOperatorSelection | null>(null);
  readonly shown = signal(true);
  submits = 0;
}

const isUserLookup = (request: HttpRequest<unknown>) =>
  request.method === 'GET' && request.url === '/api/identity/user-lookup';
const isDirectory = (request: HttpRequest<unknown>) =>
  request.method === 'GET' && request.url === '/api/organization-directory';

describe('VehicleOperatorPicker', () => {
  let fixture: ComponentFixture<Host>;
  let backend: HttpTestingController;

  beforeEach(() => {
    localStorage.clear();
    TestBed.configureTestingModule({ providers: [provideAuthTesting()] });
    backend = TestBed.inject(HttpTestingController);
  });

  afterEach(() => backend.verify());

  const el = () => fixture.nativeElement as HTMLElement;
  const host = () => fixture.componentInstance;
  const squash = (value: string | null | undefined) =>
    (value ?? '').replace(/\s+/g, ' ').trim();
  const text = () => squash(el().textContent);
  const buttons = (name: string) =>
    Array.from(el().querySelectorAll('button')).filter(
      (b) => squash(b.textContent) === name,
    );
  function button(name: string): HTMLButtonElement {
    const [found] = buttons(name);
    if (!found) {
      throw new Error(`No button "${name}".`);
    }
    return found;
  }
  function pick<T extends Element>(selector: string): T {
    const found = el().querySelector<T>(selector);
    if (!found) {
      throw new Error(`Nothing matches ${selector}.`);
    }
    return found;
  }
  const identifierInput = () =>
    pick<HTMLInputElement>('input[id$="-identifier"]');
  const searchInput = () => pick<HTMLInputElement>('input[type="search"]');
  const options = () =>
    Array.from(el().querySelectorAll<HTMLElement>('.option'));
  /** The texts of the parts of `root` (type, name, detail…), one by one. */
  const parts = (root: Element | null) =>
    Array.from(
      root?.querySelectorAll('.option-text > *, .selected-text > *') ?? [],
    ).map((part) => squash(part.textContent));
  const failure = () => el().querySelector<HTMLElement>('.failure');

  async function settle() {
    for (let i = 0; i < 3; i++) {
      await new Promise((resolve) => setTimeout(resolve));
      fixture.detectChanges();
      await fixture.whenStable();
    }
  }

  async function open() {
    await signInForTest(aUser({ id: ME }));
    fixture = TestBed.createComponent(Host);
    await settle();
  }

  function type(input: HTMLInputElement, value: string) {
    input.value = value;
    input.dispatchEvent(new Event('input'));
  }

  function choose(selector: string, value: string) {
    const select = pick<HTMLSelectElement>(selector);
    select.value = value;
    select.dispatchEvent(new Event('change'));
  }

  async function chooseOrganizations() {
    pick<HTMLInputElement>('input[type="radio"][value="ORGANIZATION"]').click();
    await settle();
  }

  async function lookUp(value: string, kind: 'email' | 'phone' = 'email') {
    if (kind === 'phone') {
      choose('select[id$="-identifier-kind"]', 'phone');
      await settle();
    }
    type(identifierInput(), value);
    button('Tìm').click();
    await settle();
  }

  async function searchFor(value: string) {
    type(searchInput(), value);
    button('Tìm').click();
    await settle();
  }

  const params = (request: TestRequest) =>
    Object.fromEntries(
      request.request.params
        .keys()
        .map((key) => [key, request.request.params.get(key)]),
    );

  function only(match: (r: HttpRequest<unknown>) => boolean): TestRequest {
    const found = backend.match(match);
    expect(found).toHaveLength(1);
    return found[0];
  }

  function reject(request: TestRequest, status: number, errorCode?: string) {
    request.flush(
      { status, errorCode, traceId: 'trace-op' },
      { status, statusText: 'Error' },
    );
  }

  /** No id (GUID) is shown anywhere, and none can be typed. */
  function expectNoIds() {
    expect(text()).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/i);
  }

  describe('a user', () => {
    it('is looked up by exact e-mail (lower-cased), with the vehicle', async () => {
      await open();
      expect(text()).toContain('Không tìm theo tên');
      await lookUp('  Binh.Tran@Example.COM ');
      const request = only(isUserLookup);
      expect(params(request)).toEqual({
        vehicleId: VEHICLE,
        email: 'binh.tran@example.com',
      });
      expect(text()).toContain('Đang tìm');
      request.flush(binh);
      await settle();
      expect(options()).toHaveLength(1);
      expect(squash(options()[0].textContent)).toContain('Trần Thị Bình');
      expectNoIds();
    });

    it('is looked up by phone, normalized to E.164', async () => {
      await open();
      await lookUp('0084 901-234.567', 'phone');
      const request = only(isUserLookup);
      expect(params(request)).toEqual({
        vehicleId: VEHICLE,
        phoneNumber: '+84901234567',
      });
      expect(request.request.urlWithParams).toContain(
        'phoneNumber=%2B84901234567',
      );
      request.flush(binh);
      await settle();
      expect(options()).toHaveLength(1);
    });

    it.each([
      ['email', '', 'Vui lòng nhập e-mail.'],
      ['email', 'binh@localhost', 'Địa chỉ e-mail không hợp lệ.'],
      ['phone', '   ', 'Vui lòng nhập số điện thoại.'],
      ['phone', '0901234567', 'Số điện thoại phải ở dạng quốc tế'],
      ['phone', '+0901234567', 'Số điện thoại phải ở dạng quốc tế'],
      ['phone', '+84 90 abc', 'Số điện thoại phải ở dạng quốc tế'],
    ] as const)(
      'refuses %s "%s" before any request',
      async (kind, value, message) => {
        await open();
        await lookUp(value, kind);
        backend.expectNone(isUserLookup);
        expect(text()).toContain(message);
        const input = identifierInput();
        expect(input.getAttribute('aria-invalid')).toBe('true');
        expect(input.getAttribute('aria-describedby')).toBe(
          `${input.id}-error`,
        );
        // Typing again clears the message.
        type(input, 'x');
        await settle();
        expect(input.getAttribute('aria-invalid')).toBeNull();
      },
    );

    it('says no active user was found, the same for unknown and suspended', async () => {
      await open();
      await lookUp('nobody@example.com');
      reject(only(isUserLookup), 404, 'User.NotFound');
      await settle();
      expect(el().querySelector('[data-state="not-found"]')).not.toBeNull();
      expect(text()).toContain('Không tìm thấy người dùng đang hoạt động');
      expect(failure()).toBeNull();
      expect(options()).toHaveLength(0);
    });

    it('chooses the user found: id and name, and shows the name only', async () => {
      await open();
      await lookUp('binh@example.com');
      only(isUserLookup).flush(binh);
      await settle();
      button('Chọn').click();
      await settle();
      expect(host().selection()).toEqual({
        type: 'USER',
        userId: binh.id,
        fullName: 'Trần Thị Bình',
      });
      const selected = pick<HTMLElement>('[data-selected]');
      expect(parts(selected)).toEqual(['Cá nhân', 'Trần Thị Bình']);
      // The search is closed once chosen.
      expect(el().querySelector('[role="search"]')).toBeNull();
      expectNoIds();
    });

    it('marks the current owner and does not let them be chosen', async () => {
      await open();
      await lookUp('an@example.com');
      only(isUserLookup).flush(owner);
      await settle();
      const [option] = options();
      expect(option.classList).toContain('is-owner');
      expect(squash(option.textContent)).toContain('Chủ sở hữu hiện tại');
      const choose = button('Chọn');
      expect(choose.disabled).toBe(true);
      choose.click();
      await settle();
      expect(host().selection()).toBeNull();
    });

    it('lets an organization-owned vehicle’s user be chosen (another party type)', async () => {
      await open();
      host().owner.set({ type: 'ORGANIZATION', id: OWNER_USER });
      await lookUp('an@example.com');
      only(isUserLookup).flush(owner);
      await settle();
      expect(button('Chọn').disabled).toBe(false);
    });
  });

  describe('an organization', () => {
    it('is searched by code or name, with the vehicle, and every type by default', async () => {
      await open();
      await chooseOrganizations();
      expect(text()).toContain('theo mã (phần đầu) hoặc tên');
      await searchFor('  abc ');
      const request = only(isDirectory);
      expect(params(request)).toEqual({ vehicleId: VEHICLE, search: 'abc' });
      request.flush(aPage([abcWarehouse, abc], 1, 20, 2));
      await settle();
      expect(text()).toContain('Tìm thấy 2 tổ chức');
      expect(options().map(parts)).toEqual([
        ['Kho bãi ABC', 'ABC-KHO · Đơn vị kho bãi'],
        ['Vận tải ABC', 'ABC-TRANS · Công ty vận tải'],
      ]);
      expectNoIds();
    });

    it('can be limited to one organization type', async () => {
      await open();
      await chooseOrganizations();
      choose('select[id$="-organization-type"]', 'SHIPPER');
      await searchFor('Vận tải');
      expect(params(only(isDirectory))).toEqual({
        vehicleId: VEHICLE,
        search: 'Vận tải',
        type: 'SHIPPER',
      });
    });

    it.each(['', ' a ', 'x'.repeat(101)])(
      'refuses the search "%s" before any request',
      async (value) => {
        await open();
        await chooseOrganizations();
        await searchFor(value);
        backend.expectNone(isDirectory);
        expect(text()).toContain('Vui lòng nhập từ 2 đến 100 ký tự.');
        expect(searchInput().getAttribute('aria-invalid')).toBe('true');
      },
    );

    it('says when no active organization matches', async () => {
      await open();
      await chooseOrganizations();
      await searchFor('zzz');
      only(isDirectory).flush(aPage([], 1, 20, 0));
      await settle();
      expect(el().querySelector('[data-state="empty"]')).not.toBeNull();
      expect(text()).toContain('Không có tổ chức đang hoạt động nào khớp');
    });

    it('pages through the API’s results, keeping the page on screen while the next loads', async () => {
      await open();
      await chooseOrganizations();
      await searchFor('abc');
      only(isDirectory).flush(aPage([abc], 1, 20, 21));
      await settle();
      expect(text()).toContain('Trang 1 / 2');
      expect(button('Trang trước').disabled).toBe(true);

      button('Trang sau').click();
      await settle();
      const next = only(isDirectory);
      expect(params(next)).toEqual({
        vehicleId: VEHICLE,
        search: 'abc',
        page: '2',
      });
      // Page 1 stays, busy and not choosable, until page 2 arrives.
      expect(options()).toHaveLength(1);
      expect(pick<HTMLElement>('.results').getAttribute('aria-busy')).toBe(
        'true',
      );
      expect(button('Chọn').disabled).toBe(true);
      // A second click while busy sends nothing more.
      button('Trang sau').click();
      await settle();
      backend.expectNone(isDirectory);

      next.flush(aPage([abcWarehouse], 2, 20, 21));
      await settle();
      expect(text()).toContain('Trang 2 / 2');
      expect(squash(options()[0].textContent)).toContain('Kho bãi ABC');

      button('Trang trước').click();
      await settle();
      expect(params(only(isDirectory))['page']).toBeUndefined();
    });

    it('does not keep another search’s results while a new search loads', async () => {
      await open();
      await chooseOrganizations();
      await searchFor('abc');
      only(isDirectory).flush(aPage([abc], 1, 20, 1));
      await settle();
      await searchFor('kho');
      expect(options()).toHaveLength(0);
      only(isDirectory).flush(aPage([abcWarehouse], 1, 20, 1));
      await settle();
      expect(options()).toHaveLength(1);
    });

    it('chooses an organization: id, code, name and type', async () => {
      await open();
      await chooseOrganizations();
      await searchFor('abc');
      only(isDirectory).flush(aPage([abc], 1, 20, 1));
      await settle();
      button('Chọn').click();
      await settle();
      expect(host().selection()).toEqual({
        type: 'ORGANIZATION',
        organizationId: abc.id,
        organizationCode: 'ABC-TRANS',
        organizationName: 'Vận tải ABC',
        organizationType: 'TRANSPORT_COMPANY',
      });
      expect(parts(pick('[data-selected]'))).toEqual([
        'Tổ chức',
        'Vận tải ABC',
        'ABC-TRANS · Công ty vận tải',
      ]);
      expectNoIds();
    });

    it('marks the owning organization and does not let it be chosen', async () => {
      await open();
      host().owner.set({ type: 'ORGANIZATION', id: abc.id.toUpperCase() });
      await chooseOrganizations();
      await searchFor('abc');
      only(isDirectory).flush(aPage([abc, abcWarehouse], 1, 20, 2));
      await settle();
      const [owning, other] = options();
      expect(owning.classList).toContain('is-owner');
      expect(owning.querySelector('button')?.disabled).toBe(true);
      expect(other.querySelector('button')?.disabled).toBe(false);
    });
  });

  describe('errors', () => {
    it.each([
      [
        403,
        'Vehicle.Forbidden',
        'Bạn không có quyền chọn bên khai thác cho phương tiện này.',
      ],
      [
        404,
        'Vehicle.NotFound',
        'Không tìm thấy phương tiện hoặc bạn không còn quyền truy cập.',
      ],
      [
        422,
        'Vehicle.PartyNotActive',
        'Bên quản lý phương tiện hiện không hoạt động',
      ],
      [
        400,
        'User.LookupIdentifierInvalid',
        'E-mail hoặc số điện thoại không hợp lệ.',
      ],
    ])(
      'user lookup %s %s: says why, with no retry',
      async (status, code, message) => {
        await open();
        await lookUp('binh@example.com');
        reject(only(isUserLookup), status, code);
        await settle();
        expect(failure()?.textContent).toContain(message);
        expect(failure()?.getAttribute('role')).toBe('alert');
        expect(buttons('Thử lại')).toHaveLength(0);
        expect(options()).toHaveLength(0);
      },
    );

    it.each([
      [403, 'Vehicle.Forbidden', 'Bạn không có quyền chọn bên khai thác'],
      [404, 'Vehicle.NotFound', 'Không tìm thấy phương tiện'],
      [
        422,
        'Vehicle.PartyNotActive',
        'Bên quản lý phương tiện hiện không hoạt động',
      ],
      [
        400,
        'OrganizationDirectory.SearchInvalid',
        'Nội dung tìm kiếm phải dài từ 2 đến 100 ký tự.',
      ],
      [400, 'Organization.TypeInvalid', 'Loại tổ chức không hợp lệ.'],
      [400, 'Paging.Invalid', 'Trang kết quả không hợp lệ.'],
    ])('directory %s %s: says why', async (status, code, message) => {
      await open();
      await chooseOrganizations();
      await searchFor('abc');
      reject(only(isDirectory), status, code);
      await settle();
      expect(failure()?.textContent).toContain(message);
      expect(buttons('Thử lại')).toHaveLength(0);
    });

    it.each([0, 503, 429])(
      '%s: offers a retry that repeats the same search on request only',
      async (status) => {
        await open();
        await lookUp('binh@example.com');
        const first = only(isUserLookup);
        if (status === 0) {
          first.error(new ProgressEvent('error'));
        } else {
          reject(first, status);
        }
        await settle();
        expect(failure()).not.toBeNull();
        if (status !== 0) {
          expect(failure()?.textContent).toContain('trace-op');
        }
        // Nothing is sent again on its own.
        backend.expectNone(isUserLookup);
        button('Thử lại').click();
        await settle();
        const again = only(isUserLookup);
        expect(params(again)).toEqual({
          vehicleId: VEHICLE,
          email: 'binh@example.com',
        });
        again.flush(binh);
        await settle();
        expect(failure()).toBeNull();
        expect(options()).toHaveLength(1);
      },
    );

    it('retries an organization page', async () => {
      await open();
      await chooseOrganizations();
      await searchFor('abc');
      only(isDirectory).flush(aPage([abc], 1, 20, 21));
      await settle();
      button('Trang sau').click();
      await settle();
      reject(only(isDirectory), 503);
      await settle();
      button('Thử lại').click();
      await settle();
      expect(params(only(isDirectory))['page']).toBe('2');
    });
  });

  describe('stale answers', () => {
    it('a newer search cancels the one in flight', async () => {
      await open();
      await lookUp('first@example.com');
      const first = only(isUserLookup);
      await lookUp('second@example.com');
      expect(first.cancelled).toBe(true);
      const second = only(isUserLookup);
      expect(params(second)['email']).toBe('second@example.com');
      second.flush(binh);
      await settle();
      expect(options()).toHaveLength(1);
    });

    it('switching between user and organization cancels the search in flight', async () => {
      await open();
      await lookUp('binh@example.com');
      const pending = only(isUserLookup);
      await chooseOrganizations();
      expect(pending.cancelled).toBe(true);
      expect(text()).not.toContain('Đang tìm');
    });

    it('another vehicle cancels the search and clears the chosen operator', async () => {
      await open();
      await lookUp('binh@example.com');
      only(isUserLookup).flush(binh);
      await settle();
      button('Chọn').click();
      await settle();
      button('Đổi').click();
      await settle();
      await lookUp('other@example.com');
      const pending = only(isUserLookup);

      host().vehicleId.set(OTHER_VEHICLE);
      await settle();
      expect(pending.cancelled).toBe(true);
      expect(host().selection()).toBeNull();
      expect(identifierInput().value).toBe('');
      expect(el().querySelector('[data-selected]')).toBeNull();

      await lookUp('binh@example.com');
      expect(params(only(isUserLookup))['vehicleId']).toBe(OTHER_VEHICLE);
    });

    it('signing out cancels the search and clears everything', async () => {
      await open();
      host().selection.set({
        type: 'USER',
        userId: binh.id,
        fullName: binh.fullName,
      });
      await settle();
      button('Đổi').click();
      await settle();
      await lookUp('other@example.com');
      const pending = only(isUserLookup);
      const signedOut = TestBed.inject(AuthSession).signOut({
        navigate: false,
      });
      await settle();
      expect(pending.cancelled).toBe(true);
      expect(host().selection()).toBeNull();
      expect(options()).toHaveLength(0);
      await respondToLogout();
      await signedOut;
    });

    it('another user clears what the previous one found and chose', async () => {
      await open();
      await chooseOrganizations();
      await searchFor('abc');
      only(isDirectory).flush(aPage([abc], 1, 20, 1));
      await settle();
      button('Chọn').click();
      await settle();
      await signInForTest(
        aUser({ id: '0193a8c0-0000-7000-8000-0000000000a7' }),
      );
      await settle();
      expect(host().selection()).toBeNull();
      expect(text()).not.toContain('Vận tải ABC');
    });

    it('a 401 or a changed session drops the answer silently', async () => {
      await open();
      await lookUp('binh@example.com');
      reject(only(isUserLookup), 401);
      await settle();
      expect(failure()).toBeNull();
      expect(options()).toHaveLength(0);
      // The interceptor's refresh, if any, is the session's business.
      backend.match(() => true);
    });

    it('going away cancels the search in flight', async () => {
      await open();
      await lookUp('binh@example.com');
      const pending = only(isUserLookup);
      host().shown.set(false);
      await settle();
      expect(pending.cancelled).toBe(true);
    });
  });

  describe('changing the choice', () => {
    async function withChosen() {
      await open();
      host().selection.set({
        type: 'USER',
        userId: binh.id,
        fullName: binh.fullName,
      });
      await settle();
    }

    it('Đổi searches again and keeps the current choice until another is picked', async () => {
      await withChosen();
      button('Đổi').click();
      await settle();
      expect(el().querySelector('[role="search"]')).not.toBeNull();
      button('Giữ lựa chọn hiện tại').click();
      await settle();
      expect(el().querySelector('[role="search"]')).toBeNull();
      expect(host().selection()?.type).toBe('USER');

      button('Đổi').click();
      await settle();
      await chooseOrganizations();
      await searchFor('abc');
      only(isDirectory).flush(aPage([abc], 1, 20, 1));
      await settle();
      expect(host().selection()?.type).toBe('USER');
      button('Chọn').click();
      await settle();
      expect(host().selection()?.type).toBe('ORGANIZATION');
    });

    it('Bỏ chọn clears the choice', async () => {
      await withChosen();
      button('Bỏ chọn').click();
      await settle();
      expect(host().selection()).toBeNull();
      expect(el().querySelector('[role="search"]')).not.toBeNull();
    });
  });

  describe('inside a form', () => {
    it('Enter searches and never submits the host form', async () => {
      await open();
      const input = identifierInput();
      type(input, 'binh@example.com');
      input.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Enter',
          bubbles: true,
          cancelable: true,
        }),
      );
      await settle();
      only(isUserLookup).flush(binh);
      await settle();
      expect(host().submits).toBe(0);
    });

    it('only has type="button" buttons, so none submits the host form', async () => {
      await open();
      expect(
        Array.from(el().querySelectorAll('button')).every(
          (b) => b.type === 'button',
        ),
      ).toBe(true);
      button('Tìm').click();
      await settle();
      expect(host().submits).toBe(0);
    });

    it('has no input for an id', async () => {
      await open();
      const inputs = () =>
        Array.from(
          el().querySelectorAll<HTMLInputElement>('input:not([type="radio"])'),
        );
      expect(inputs().map((i) => i.type)).toEqual(['email']);
      await chooseOrganizations();
      expect(inputs().map((i) => i.type)).toEqual(['search']);
    });
  });
});
