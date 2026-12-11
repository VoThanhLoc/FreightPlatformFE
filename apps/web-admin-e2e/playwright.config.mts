import { defineConfig, devices } from '@playwright/test';
import { nxE2EPreset } from '@nx/playwright/preset';
import { getReadyUrl, workspaceRoot } from '@nx/devkit';

const isCI = !!process.env['CI'];
// Local development: the same-origin topology. `nx run web-portal:serve` is
// the front door on :4200 and starts the Admin dev server, served under
// /admin/, behind it (Admin, Portal and /api share one origin).
// CI: the production build, served statically on its own port (base href /).
// Specs navigate with base-relative paths (`goto('login')`), which work in
// both. The cross-app and dev-proxy specs need the same-origin topology, so
// CI mode leaves them out.
// For CI, you may want to set BASE_URL to the deployed application.
// getReadyUrl moves the address to the port the dev server task reported.
const serverURL = isCI
  ? getReadyUrl('http://localhost:4300/')
  : getReadyUrl('http://localhost:4200/admin/');
const baseURL = process.env['BASE_URL'] || serverURL;

/**
 * Read environment variables from file.
 * https://github.com/motdotla/dotenv
 */
// import 'dotenv/config';

/**
 * See https://playwright.dev/docs/test-configuration.
 *
 * Generated as a .mts file so Node forces ESM regardless of workspace
 * `type`. Playwright routes `.mts` through its ESM loader (dynamic import,
 * bypassing the pirates CJS-compile path), and Nx's native TS strip loads
 * `.mts` directly. Playwright's configLoader auto-discovers
 * `playwright.config.mts` via its extension list
 * (.ts/.js/.mts/.mjs/.cts/.cjs).
 */
export default defineConfig({
  ...nxE2EPreset(import.meta.dirname, { testDir: './src' }),
  testIgnore: isCI ? ['**/cross-app.spec.ts', '**/dev-proxy.spec.ts'] : [],
  /* Shared settings for all the projects below. See https://playwright.dev/docs/api/class-testoptions. */
  use: {
    baseURL,
    /* Collect trace when retrying the failed test. See https://playwright.dev/docs/trace-viewer */
    trace: 'on-first-retry',
  },
  webServer: {
    command: isCI
      ? 'npx nx run web-admin:serve-static'
      : 'npx nx run web-portal:serve',
    // Ready once Admin answers through the front door.
    url: serverURL,
    reuseExistingServer: true,
    cwd: workspaceRoot,
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
    // Enable more browsers when cross-browser coverage is needed:
    // { name: 'firefox', use: { ...devices['Desktop Firefox'] } },
    // { name: 'webkit', use: { ...devices['Desktop Safari'] } },
  ],
});
