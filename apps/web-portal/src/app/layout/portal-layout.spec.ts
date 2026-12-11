import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { provideAuthTesting } from '@freight-platform/auth/testing';
import { PortalLayout } from './portal-layout';
import { PORTAL_NAVIGATION } from './navigation';

describe('PortalLayout', () => {
  it('renders the shared shell with the portal navigation', async () => {
    TestBed.configureTestingModule({
      providers: [provideRouter([]), provideAuthTesting()],
    });
    const fixture = TestBed.createComponent(PortalLayout);
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;

    expect(el.querySelector('fp-ui-app-shell')).not.toBeNull();
    expect(el.querySelector('.brand-label')?.textContent).toBe('Portal');
    expect(el.querySelectorAll('aside a.item')).toHaveLength(
      PORTAL_NAVIGATION.flatMap((section) => section.items).length,
    );
    expect(el.querySelector('main router-outlet')).not.toBeNull();
    expect(
      el.querySelector('fp-ui-app-shell')?.getAttribute('data-sidebar-tone'),
    ).toBe('light');
    // No account area without a signed-in user.
    expect(el.querySelector('fp-ui-account-menu')).toBeNull();
  });
});
