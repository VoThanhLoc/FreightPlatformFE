import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { AccessDeniedPage } from './access-denied-page';

describe('AccessDeniedPage', () => {
  it('explains access is denied and links back home', async () => {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const fixture = TestBed.createComponent(AccessDeniedPage);
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;

    expect(el.querySelector('h2')?.textContent).toBe('Access denied');
    expect(el.querySelector('.state-icon i')?.className).toBe('pi pi-lock');
    expect(el.querySelector('a')?.getAttribute('href')).toBe('/');
  });

  it('explains when an active organization is required', async () => {
    TestBed.configureTestingModule({ providers: [provideRouter([])] });
    const fixture = TestBed.createComponent(AccessDeniedPage);
    fixture.componentRef.setInput('reason', 'organization-required');
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;

    expect(el.querySelector('h2')?.textContent).toBe('Organization required');
    expect(el.querySelector('p')?.textContent).toContain(
      'Select an organization',
    );
  });
});
