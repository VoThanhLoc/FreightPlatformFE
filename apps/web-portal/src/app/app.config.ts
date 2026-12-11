import {
  ApplicationConfig,
  provideBrowserGlobalErrorListeners,
} from '@angular/core';
import { provideRouter, withComponentInputBinding } from '@angular/router';
import { provideApi } from '@freight-platform/api';
import { provideAuth } from '@freight-platform/auth';
import { provideAppTitle, provideUi } from '@freight-platform/ui';
import { environment } from '../environments/environment';
import { appRoutes } from './app.routes';

export const appConfig: ApplicationConfig = {
  providers: [
    provideBrowserGlobalErrorListeners(),
    provideRouter(appRoutes, withComponentInputBinding()),
    provideAppTitle('FreightPlatform Portal'),
    provideApi({ baseUrl: environment.apiBaseUrl }),
    provideAuth({
      deviceName: 'FreightPlatform Web Portal',
      storageKey: 'fp.portal',
    }),
    provideUi(),
  ],
};
