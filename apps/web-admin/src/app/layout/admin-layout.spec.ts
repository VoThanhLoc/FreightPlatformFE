import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { provideAuthTesting } from '@freight-platform/auth/testing';
import { AdminLayout } from './admin-layout';
import { ADMIN_NAVIGATION } from './navigation';

describe('AdminLayout', () => {
  it('renders the shared shell with the admin navigation', async () => {
    TestBed.configureTestingModule({
      providers: [provideRouter([]), provideAuthTesting()],
    });
    const fixture = TestBed.createComponent(AdminLayout);
    await fixture.whenStable();
    const el = fixture.nativeElement as HTMLElement;

    expect(el.querySelector('fp-ui-app-shell')).not.toBeNull();
    expect(el.querySelector('.brand-label')?.textContent).toBe('Admin');
    expect(el.querySelectorAll('aside a.item')).toHaveLength(
      ADMIN_NAVIGATION.flatMap((section) => section.items).length,
    );
    expect(el.querySelector('main router-outlet')).not.toBeNull();
    expect(
      el.querySelector('fp-ui-app-shell')?.getAttribute('data-sidebar-tone'),
    ).toBe('dark');
  });
});
