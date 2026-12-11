import { EnvironmentProviders, makeEnvironmentProviders } from '@angular/core';
import { providePrimeNG } from 'primeng/config';
import { FreightPlatformPreset } from './theme';

/**
 * Shared PrimeNG configuration and theme for FreightPlatform applications.
 * Call once from the application's `app.config.ts`.
 */
export function provideUi(): EnvironmentProviders {
  return makeEnvironmentProviders([
    providePrimeNG({
      theme: {
        preset: FreightPlatformPreset,
        options: {
          // Dark mode is opt-in via a class on <html>; not system-driven.
          darkModeSelector: '.fp-dark',
        },
      },
    }),
  ]);
}
