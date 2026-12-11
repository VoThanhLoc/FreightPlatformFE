import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router, RouterOutlet, Routes } from '@angular/router';
import { BlankPage } from '../../testing/test-helpers';
import { Breadcrumb } from './breadcrumb';

@Component({ imports: [RouterOutlet], template: '<router-outlet />' })
class OutletPage {}

const routes: Routes = [
  {
    path: 'fleet',
    component: OutletPage,
    data: { breadcrumb: 'Fleet' },
    children: [
      { path: '', component: BlankPage },
      {
        path: 'vehicles/:id',
        component: BlankPage,
        data: { breadcrumb: 'Vehicle details' },
      },
    ],
  },
  {
    path: 'same-url',
    data: { breadcrumb: 'Parent' },
    children: [
      { path: '', component: BlankPage, data: { breadcrumb: 'Child' } },
    ],
  },
  { path: 'no-breadcrumb', component: BlankPage },
];

describe('Breadcrumb', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideRouter(routes)] });
  });

  async function render(url: string, home?: null) {
    await TestBed.inject(Router).navigateByUrl(url);
    const fixture = TestBed.createComponent(Breadcrumb);
    if (home === null) {
      fixture.componentRef.setInput('home', null);
    }
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;
    return { fixture, el };
  }

  const labels = (el: HTMLElement) =>
    Array.from(el.querySelectorAll('.crumb:not(.home)')).map((n) =>
      n.textContent?.trim(),
    );

  it('renders one item per route that declares breadcrumb data', async () => {
    const { el } = await render('/fleet/vehicles/42');

    expect(el.querySelector('nav')?.getAttribute('aria-label')).toBe(
      'Breadcrumb',
    );
    expect(labels(el)).toEqual(['Fleet', 'Vehicle details']);
  });

  it('links ancestors and marks the last item as the current page', async () => {
    const { el } = await render('/fleet/vehicles/42');

    const home = el.querySelector('a.home');
    expect(home?.getAttribute('href')).toBe('/');
    expect(home?.getAttribute('aria-label')).toBe('Home');

    const fleet = el.querySelector('a.crumb:not(.home)');
    expect(fleet?.textContent?.trim()).toBe('Fleet');
    expect(fleet?.getAttribute('href')).toBe('/fleet');

    const current = el.querySelector('[aria-current="page"]');
    expect(current?.tagName).toBe('SPAN');
    expect(current?.textContent?.trim()).toBe('Vehicle details');
  });

  it('updates after navigation', async () => {
    const { fixture, el } = await render('/fleet');
    expect(labels(el)).toEqual(['Fleet']);

    await TestBed.inject(Router).navigateByUrl('/fleet/vehicles/7');
    await fixture.whenStable();

    expect(labels(el)).toEqual(['Fleet', 'Vehicle details']);
  });

  it('keeps only the deepest label when routes share a URL', async () => {
    const { el } = await render('/same-url');

    expect(labels(el)).toEqual(['Child']);
  });

  it('renders only the home link for routes without breadcrumb data', async () => {
    const { el } = await render('/no-breadcrumb');

    expect(labels(el)).toEqual([]);
    expect(el.querySelector('a.home')).not.toBeNull();
  });

  it('omits the home link and leading separator when home is null', async () => {
    const { el } = await render('/fleet', null);

    expect(el.querySelector('a.home')).toBeNull();
    expect(el.querySelector('.separator')).toBeNull();
    expect(labels(el)).toEqual(['Fleet']);
  });
});
