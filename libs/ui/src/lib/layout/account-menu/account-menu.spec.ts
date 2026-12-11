import { TestBed } from '@angular/core/testing';
import { AccountMenu, AccountOrganization } from './account-menu';

const organizations: AccountOrganization[] = [
  { id: 'org-acme', name: 'Acme Logistics' },
  { id: 'org-globex', name: 'Globex Freight' },
];

describe('AccountMenu', () => {
  async function render(inputs: Record<string, unknown>) {
    const fixture = TestBed.createComponent(AccountMenu);
    fixture.componentRef.setInput('name', 'Nguyen Van A');
    for (const [key, value] of Object.entries(inputs)) {
      fixture.componentRef.setInput(key, value);
    }
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    const trigger = el.querySelector<HTMLButtonElement>('button.account');
    const open = async () => {
      trigger?.click();
      await fixture.whenStable();
    };
    const menuItem = (label: string) =>
      Array.from(
        document.querySelectorAll<HTMLElement>('.p-menu .p-menu-item'),
      ).find((item) => item.textContent?.trim() === label);
    return { fixture, el, trigger, open, menuItem };
  }

  afterEach(() =>
    document.querySelectorAll('.p-menu').forEach((menu) => menu.remove()),
  );

  it('shows the user, initials and active organization', async () => {
    const { el } = await render({
      showOrganizations: true,
      organizations,
      activeOrganizationId: 'org-globex',
    });

    expect(el.querySelector('.account-name')?.textContent).toBe('Nguyen Van A');
    expect(el.querySelector('.account-organization')?.textContent?.trim()).toBe(
      'Globex Freight',
    );
    expect(el.querySelector('p-avatar')?.textContent?.trim()).toBe('NA');
  });

  it('says so when the user has no organization', async () => {
    const { el } = await render({ showOrganizations: true });

    expect(el.querySelector('.account-organization')?.textContent?.trim()).toBe(
      'No organization',
    );
  });

  it('hides organization details when the switcher is not used (admin)', async () => {
    const { el } = await render({});

    expect(el.querySelector('.account-organization')).toBeNull();
  });

  it('opens a menu announced to assistive technology', async () => {
    const { trigger, open, fixture } = await render({});
    expect(trigger?.getAttribute('aria-haspopup')).toBe('menu');
    expect(trigger?.getAttribute('aria-expanded')).toBe('false');

    await open();
    await fixture.whenStable();

    expect(trigger?.getAttribute('aria-expanded')).toBe('true');
    expect(
      document.getElementById(trigger?.getAttribute('aria-controls') ?? ''),
    ).not.toBeNull();
  });

  it('switches organization from the menu', async () => {
    const { fixture, open, menuItem } = await render({
      showOrganizations: true,
      organizations,
      activeOrganizationId: 'org-acme',
    });
    const selected = vi.fn();
    fixture.componentInstance.organizationSelected.subscribe(selected);
    await open();

    menuItem('Acme Logistics')
      ?.querySelector<HTMLElement>('a, .p-menu-item-link')
      ?.click();
    menuItem('Globex Freight')
      ?.querySelector<HTMLElement>('a, .p-menu-item-link')
      ?.click();

    expect(selected).toHaveBeenCalledTimes(1); // the active one is not re-selected
    expect(selected).toHaveBeenCalledWith('org-globex');
  });

  it('signs out from the menu', async () => {
    const { fixture, open, menuItem } = await render({});
    const signOut = vi.fn();
    fixture.componentInstance.signOut.subscribe(signOut);
    await open();

    menuItem('Sign out')
      ?.querySelector<HTMLElement>('a, .p-menu-item-link')
      ?.click();

    expect(signOut).toHaveBeenCalledTimes(1);
  });
});
