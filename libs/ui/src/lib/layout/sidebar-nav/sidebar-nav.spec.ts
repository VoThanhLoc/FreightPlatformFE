import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { BlankPage, TEST_NAVIGATION } from '../../testing/test-helpers';
import { SidebarNav } from './sidebar-nav';

describe('SidebarNav', () => {
  async function render(collapsed = false) {
    TestBed.configureTestingModule({
      providers: [provideRouter([{ path: '**', component: BlankPage }])],
    });
    const fixture = TestBed.createComponent(SidebarNav);
    fixture.componentRef.setInput('sections', TEST_NAVIGATION);
    fixture.componentRef.setInput('collapsed', collapsed);
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    const links = () =>
      Array.from(el.querySelectorAll<HTMLAnchorElement>('a.item'));
    return { fixture, el, links };
  }

  it('renders section labels and a link for every item', async () => {
    const { el, links } = await render();

    expect(el.querySelector('nav')?.getAttribute('aria-label')).toBe(
      'Main navigation',
    );
    expect(
      Array.from(el.querySelectorAll('.section-label')).map((n) =>
        n.textContent?.trim(),
      ),
    ).toEqual(['Network']);
    expect(links().map((a) => a.textContent?.trim())).toEqual([
      'Dashboard',
      'Vehicles',
      'Drivers',
    ]);
    expect(links().map((a) => a.getAttribute('href'))).toEqual([
      '/dashboard',
      '/vehicles',
      '/drivers',
    ]);
  });

  it('marks only the link of the current route as active', async () => {
    const { fixture, el } = await render();

    await TestBed.inject(Router).navigateByUrl('/vehicles');
    await fixture.whenStable();

    const active = el.querySelectorAll('a.active');
    expect(active).toHaveLength(1);
    expect(active[0].textContent?.trim()).toBe('Vehicles');
    expect(active[0].getAttribute('aria-current')).toBe('page');
  });

  it('hides labels when collapsed but keeps accessible names', async () => {
    const { el, links } = await render(true);

    expect(el.querySelector('.label')).toBeNull();
    expect(el.querySelector('.section-label')).toBeNull();
    expect(links().map((a) => a.getAttribute('aria-label'))).toEqual([
      'Dashboard',
      'Vehicles',
      'Drivers',
    ]);
  });

  it('emits navigate when a link is clicked', async () => {
    const { fixture, links } = await render();
    const navigate = vi.fn();
    fixture.componentInstance.navigate.subscribe(navigate);

    links()[1].click();

    expect(navigate).toHaveBeenCalledTimes(1);
  });
});
