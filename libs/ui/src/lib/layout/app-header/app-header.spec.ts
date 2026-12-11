import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { AppHeader } from './app-header';

describe('AppHeader', () => {
  async function render(
    inputs: { sidebarExpanded?: boolean; sidebarId?: string } = {},
  ) {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const fixture = TestBed.createComponent(AppHeader);
    for (const [key, value] of Object.entries(inputs)) {
      fixture.componentRef.setInput(key, value);
    }
    await fixture.whenStable();
    return { fixture, el: fixture.nativeElement as HTMLElement };
  }

  it('emits toggleSidebar when the toggle is clicked', async () => {
    const { fixture, el } = await render();
    const toggle = vi.fn();
    fixture.componentInstance.toggleSidebar.subscribe(toggle);

    el.querySelector<HTMLButtonElement>('button.toggle')?.click();

    expect(toggle).toHaveBeenCalledTimes(1);
  });

  it('describes the controlled navigation on the toggle', async () => {
    const { el } = await render({ sidebarExpanded: true, sidebarId: 'nav-id' });
    const button = el.querySelector('button.toggle');

    expect(button?.getAttribute('aria-label')).toBe('Toggle navigation');
    expect(button?.getAttribute('aria-expanded')).toBe('true');
    expect(button?.getAttribute('aria-controls')).toBe('nav-id');
  });

  it('renders the breadcrumb area', async () => {
    const { el } = await render();

    expect(
      el.querySelector('fp-ui-breadcrumb nav[aria-label="Breadcrumb"]'),
    ).not.toBeNull();
  });

  it('renders the notification placeholder as unavailable', async () => {
    const { el } = await render();
    const button = el.querySelector('button.notifications');

    expect(button?.getAttribute('aria-label')).toBe('Notifications');
    expect(button?.getAttribute('aria-disabled')).toBe('true');
  });

  it('projects the account area supplied by the application', async () => {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const fixture = TestBed.createComponent(HeaderHost);
    await fixture.whenStable();

    expect(
      (fixture.nativeElement as HTMLElement).querySelector('.actions .account')
        ?.textContent,
    ).toBe('Account area');
  });
});

@Component({
  imports: [AppHeader],
  template: `<fp-ui-app-header
    ><span class="account">Account area</span></fp-ui-app-header
  >`,
})
class HeaderHost {}
