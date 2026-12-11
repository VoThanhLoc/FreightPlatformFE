import { BreakpointObserver, BreakpointState } from '@angular/cdk/layout';
import { Component, Provider } from '@angular/core';
import { BehaviorSubject, map } from 'rxjs';
import { NavSection } from '../layout/navigation';

// Test-only helpers. Not exported from the library's public API.

/** Empty routed component for test routes. */
@Component({ template: '' })
export class BlankPage {}

export const TEST_NAVIGATION: readonly NavSection[] = [
  {
    items: [
      { label: 'Dashboard', route: '/dashboard', icon: 'pi pi-th-large' },
    ],
  },
  {
    label: 'Network',
    items: [
      { label: 'Vehicles', route: '/vehicles', icon: 'pi pi-truck' },
      { label: 'Drivers', route: '/drivers', icon: 'pi pi-id-card' },
    ],
  },
];

/** Controllable BreakpointObserver: `viewport.next(true)` switches to desktop. */
export function fakeBreakpointObserver(desktop: boolean): {
  provider: Provider;
  viewport: BehaviorSubject<boolean>;
} {
  const viewport = new BehaviorSubject(desktop);
  const observer: Pick<BreakpointObserver, 'observe' | 'isMatched'> = {
    observe: () =>
      viewport.pipe(
        map((matches): BreakpointState => ({ matches, breakpoints: {} })),
      ),
    isMatched: () => viewport.value,
  };
  return {
    provider: { provide: BreakpointObserver, useValue: observer },
    viewport,
  };
}
