import { Component, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { TestBed } from '@angular/core/testing';
import {
  ActivatedRoute,
  provideRouter,
  Router,
  RouterOutlet,
  Routes,
} from '@angular/router';
import { map } from 'rxjs';
import { Breadcrumb } from './breadcrumb';
import { BreadcrumbLabels, bindBreadcrumbLabel } from './breadcrumb-labels';

/**
 * Stand-in for what a detail page has loaded, by id: `undefined` = still
 * loading, `null` = failed, a string = the loaded name.
 */
const loaded = signal<Record<string, string | null | undefined>>({});

/** A detail page that publishes the name it loaded; it never fetches for the breadcrumb. */
@Component({ template: '<p class="page">detail</p>' })
class DetailPage {
  private readonly id = toSignal(
    inject(ActivatedRoute).paramMap.pipe(map((p) => p.get('id') ?? '')),
    { initialValue: '' },
  );
  constructor() {
    bindBreadcrumbLabel(computed(() => loaded()[this.id()]));
  }
}

@Component({ template: '' })
class ListPage {}

@Component({
  imports: [Breadcrumb, RouterOutlet],
  template: '<fp-ui-breadcrumb /><router-outlet />',
})
class ShellPage {}

const routes: Routes = [
  {
    path: 'organizations',
    data: { breadcrumb: 'Organizations' },
    children: [
      { path: '', component: ListPage },
      {
        path: ':id',
        component: DetailPage,
        data: { breadcrumb: 'Organization' },
      },
    ],
  },
  { path: 'elsewhere', component: ListPage, data: { breadcrumb: 'Elsewhere' } },
];

describe('Breadcrumb dynamic labels', () => {
  beforeEach(() => {
    loaded.set({});
    TestBed.configureTestingModule({ providers: [provideRouter(routes)] });
  });

  async function render(url: string) {
    const router = TestBed.inject(Router);
    const fixture = TestBed.createComponent(ShellPage);
    await router.navigateByUrl(url);
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    const labels = () =>
      Array.from(el.querySelectorAll('.crumb:not(.home)')).map((n) =>
        n.textContent?.trim(),
      );
    const go = async (next: string) => {
      await router.navigateByUrl(next);
      await fixture.whenStable();
    };
    return { fixture, labels, go };
  }

  it('shows the static label while the page is loading, then the loaded name', async () => {
    const { fixture, labels } = await render('/organizations/a');
    expect(labels()).toEqual(['Organizations', 'Organization']);

    loaded.set({ a: 'Acme Logistics' });
    await fixture.whenStable();
    expect(labels()).toEqual(['Organizations', 'Acme Logistics']);
  });

  it('falls back to the static label when loading fails', async () => {
    loaded.set({ a: null });
    const { labels } = await render('/organizations/a');
    expect(labels()).toEqual(['Organizations', 'Organization']);
  });

  it('never shows one organization name on another organization page', async () => {
    loaded.set({ a: 'Acme Logistics' });
    const { fixture, labels, go } = await render('/organizations/a');
    expect(labels()).toEqual(['Organizations', 'Acme Logistics']);

    // Same component, new id: B is still loading, so A's name must not stay.
    await go('/organizations/b');
    expect(labels()).toEqual(['Organizations', 'Organization']);
    expect(
      TestBed.inject(BreadcrumbLabels).labels().has('/organizations/a'),
    ).toBe(false);

    loaded.set({ a: 'Acme Logistics', b: 'Blue Freight' });
    await fixture.whenStable();
    expect(labels()).toEqual(['Organizations', 'Blue Freight']);
  });

  it('removes the label when the page is left', async () => {
    loaded.set({ a: 'Acme Logistics' });
    const { labels, go } = await render('/organizations/a');
    await go('/elsewhere');
    expect(labels()).toEqual(['Elsewhere']);
    expect(TestBed.inject(BreadcrumbLabels).labels().size).toBe(0);
  });

  it('drops every label on clear (e.g. when the signed-in user changes)', async () => {
    loaded.set({ a: 'Acme Logistics' });
    const { fixture, labels } = await render('/organizations/a');
    TestBed.inject(BreadcrumbLabels).clear();
    await fixture.whenStable();
    expect(labels()).toEqual(['Organizations', 'Organization']);
  });

  it('labels only the exact URL it was published for', async () => {
    const { fixture, labels } = await render('/organizations');
    TestBed.inject(BreadcrumbLabels).set('/organizations/zzz', 'Other');
    await fixture.whenStable();
    expect(labels()).toEqual(['Organizations']);
  });
});
