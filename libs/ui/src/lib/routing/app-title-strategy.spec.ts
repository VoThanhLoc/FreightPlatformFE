import { TestBed } from '@angular/core/testing';
import { Title } from '@angular/platform-browser';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { BlankPage } from '../testing/test-helpers';
import { provideAppTitle } from './app-title-strategy';

describe('AppTitleStrategy', () => {
  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: 'vehicles', title: 'Vehicles', component: BlankPage },
          { path: 'untitled', component: BlankPage },
        ]),
        provideAppTitle('FreightPlatform Portal'),
      ],
    });
  });

  it('suffixes route titles with the application title', async () => {
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/vehicles');

    expect(TestBed.inject(Title).getTitle()).toBe(
      'Vehicles | FreightPlatform Portal',
    );
  });

  it('falls back to the application title for untitled routes', async () => {
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/untitled');

    expect(TestBed.inject(Title).getTitle()).toBe('FreightPlatform Portal');
  });
});
