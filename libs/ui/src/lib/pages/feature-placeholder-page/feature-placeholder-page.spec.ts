import { TestBed } from '@angular/core/testing';
import { provideRouter, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { FeaturePlaceholderPage } from './feature-placeholder-page';

describe('FeaturePlaceholderPage', () => {
  it('binds heading and description from route data', async () => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter(
          [
            {
              path: 'vehicles',
              component: FeaturePlaceholderPage,
              data: { heading: 'Vehicles', description: 'Fleet overview' },
            },
          ],
          withComponentInputBinding(),
        ),
      ],
    });
    const harness = await RouterTestingHarness.create();

    await harness.navigateByUrl('/vehicles');
    const el = harness.routeNativeElement as HTMLElement;

    expect(el.querySelector('h1')?.textContent).toBe('Vehicles');
    expect(el.querySelector('.description')?.textContent).toBe(
      'Fleet overview',
    );
    expect(el.querySelector('h2')?.textContent).toBe('Not available yet');
  });
});
