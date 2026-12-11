import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import {
  BlankPage,
  fakeBreakpointObserver,
  TEST_NAVIGATION,
} from '../../testing/test-helpers';
import { AppShell } from './app-shell';

@Component({
  imports: [AppShell],
  template: `
    <fp-ui-app-shell
      productName="FreightPlatform"
      productLabel="Portal"
      sidebarTone="dark"
      [navigation]="navigation"
    >
      <span class="account" fpHeaderAccount>Account area</span>
      <p class="projected">Page content</p>
    </fp-ui-app-shell>
  `,
})
class HostPage {
  protected readonly navigation = TEST_NAVIGATION;
}

describe('AppShell', () => {
  async function render(desktop: boolean) {
    const breakpoints = fakeBreakpointObserver(desktop);
    TestBed.configureTestingModule({
      providers: [
        provideRouter([{ path: '**', component: BlankPage }]),
        breakpoints.provider,
      ],
    });
    const fixture = TestBed.createComponent(HostPage);
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    const shell = () => el.querySelector('.shell') as HTMLElement;
    const toggle = () => el.querySelector('button.toggle') as HTMLButtonElement;
    const click = async (target: Element | null) => {
      (target as HTMLElement).click();
      await fixture.whenStable();
    };
    return {
      fixture,
      el,
      shell,
      toggle,
      click,
      viewport: breakpoints.viewport,
    };
  }

  it('renders brand, navigation, header and projected content', async () => {
    const { el } = await render(true);

    expect(el.querySelector('.brand-name')?.textContent).toBe(
      'FreightPlatform',
    );
    expect(el.querySelector('.brand-label')?.textContent).toBe('Portal');
    expect(el.querySelectorAll('aside a.item')).toHaveLength(3);
    expect(el.querySelector('fp-ui-app-header')).not.toBeNull();
    expect(
      el.querySelector('main#fp-main-content .projected')?.textContent,
    ).toBe('Page content');
    expect(
      el.querySelector('fp-ui-app-header .actions [fpHeaderAccount]')
        ?.textContent,
    ).toBe('Account area');
    expect(el.querySelector('main [fpHeaderAccount]')).toBeNull();
  });

  it('exposes the sidebar tone for styling', async () => {
    const { el } = await render(true);

    expect(
      el.querySelector('fp-ui-app-shell')?.getAttribute('data-sidebar-tone'),
    ).toBe('dark');
  });

  it('connects the toggle to the sidebar', async () => {
    const { el, toggle } = await render(true);

    expect(toggle().getAttribute('aria-controls')).toBe('fp-sidebar');
    expect(el.querySelector('aside#fp-sidebar')).not.toBeNull();
  });

  describe('on desktop', () => {
    it('shows the expanded sidebar by default', async () => {
      const { shell, toggle } = await render(true);

      expect(shell().classList).toContain('desktop');
      expect(shell().classList).not.toContain('rail');
      expect(toggle().getAttribute('aria-expanded')).toBe('true');
    });

    it('collapses to an icon rail and expands again', async () => {
      const { el, shell, toggle, click } = await render(true);

      await click(toggle());
      expect(shell().classList).toContain('rail');
      expect(toggle().getAttribute('aria-expanded')).toBe('false');
      expect(el.querySelector('.brand-text')).toBeNull();
      expect(el.querySelector('aside .label')).toBeNull();

      await click(toggle());
      expect(shell().classList).not.toContain('rail');
      expect(el.querySelector('aside .label')).not.toBeNull();
    });

    it('never renders the mobile backdrop', async () => {
      const { el, toggle, click } = await render(true);

      await click(toggle());

      expect(el.querySelector('.backdrop')).toBeNull();
    });
  });

  describe('on tablet and mobile', () => {
    it('starts with the drawer closed', async () => {
      const { el, shell, toggle } = await render(false);

      expect(shell().classList).not.toContain('desktop');
      expect(shell().classList).not.toContain('drawer-open');
      expect(el.querySelector('.backdrop')).toBeNull();
      expect(toggle().getAttribute('aria-expanded')).toBe('false');
    });

    it('opens the drawer with the toggle and closes it via the backdrop', async () => {
      const { el, shell, toggle, click } = await render(false);

      await click(toggle());
      expect(shell().classList).toContain('drawer-open');
      expect(toggle().getAttribute('aria-expanded')).toBe('true');

      await click(el.querySelector('.backdrop'));
      expect(shell().classList).not.toContain('drawer-open');
    });

    it('closes the drawer on Escape', async () => {
      const { fixture, shell, toggle, click } = await render(false);
      await click(toggle());

      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      await fixture.whenStable();

      expect(shell().classList).not.toContain('drawer-open');
    });

    it('closes the drawer after navigating', async () => {
      const { el, shell, toggle, click } = await render(false);
      await click(toggle());

      await click(el.querySelector('aside a.item'));

      expect(shell().classList).not.toContain('drawer-open');
    });

    it('switches to the desktop layout when the viewport grows', async () => {
      const { fixture, shell, toggle, click, viewport } = await render(false);
      await click(toggle());

      viewport.next(true);
      await fixture.whenStable();

      expect(shell().classList).toContain('desktop');
      expect(shell().classList).not.toContain('drawer-open');
    });
  });

  it('moves focus to the main content from the skip link', async () => {
    const { el, click } = await render(true);

    await click(el.querySelector('.skip-link'));

    expect(document.activeElement?.id).toBe('fp-main-content');
  });
});
