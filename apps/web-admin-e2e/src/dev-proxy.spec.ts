import { expect, test } from '@playwright/test';

// The development front door (http://localhost:4200) must not add CORS to API
// responses. The Angular dev server reflects any request Origin in
// `Access-Control-Allow-Origin`; apps/web-portal/proxy.conf.mjs removes every
// `Access-Control-*` header from /api responses. These requests go over HTTP
// to the dev server itself (not through the browser's fake API), so they test
// the real proxy whether or not a backend is running behind it.

const FOREIGN = 'http://evil.example';

const corsHeaders = (headers: Record<string, string>) =>
  Object.keys(headers).filter((name) => name.startsWith('access-control-'));

test.describe('development proxy', () => {
  let origin: string;

  test.beforeEach(({ baseURL }) => {
    if (!baseURL?.endsWith('/admin/')) {
      throw new Error('Needs Admin under /admin/ (same-origin topology).');
    }
    origin = new URL(baseURL).origin;
  });

  const cases: { label: string; headers: Record<string, string> }[] = [
    { label: 'none', headers: {} },
    {
      label: 'http://localhost:4200',
      headers: { Origin: 'http://localhost:4200' },
    },
    { label: FOREIGN, headers: { Origin: FOREIGN } },
  ];

  for (const { label, headers } of cases) {
    test(`adds no CORS headers to /api responses (Origin ${label})`, async ({
      request,
    }) => {
      const responses = [
        await request.post(`${origin}/api`, { headers }),
        await request.post(`${origin}/api/auth/refresh-token`, {
          headers: {
            ...headers,
            'Content-Type': 'application/json',
            'X-FP-Client': 'browser',
          },
          data: {},
        }),
        await request.get(`${origin}/api/organizations`, { headers }),
        await request.fetch(`${origin}/api/auth/login`, {
          method: 'OPTIONS',
          headers: {
            ...headers,
            'Access-Control-Request-Method': 'POST',
            'Access-Control-Request-Headers': 'content-type,x-fp-client',
          },
        }),
      ];
      for (const response of responses) {
        expect(corsHeaders(response.headers()), response.url()).toEqual([]);
      }
    });
  }

  test('leaves non-API routes to the dev server (/api-docs is not /api)', async ({
    request,
  }) => {
    // The dev server's own behavior, unchanged: proves the CORS middleware is
    // active, so the /api assertions above are meaningful.
    const docs = await request.get(`${origin}/api-docs`, {
      headers: { Origin: FOREIGN, Accept: 'text/html' },
    });
    expect(docs.status()).toBe(200);
    expect(docs.headers()['access-control-allow-origin']).toBe(FOREIGN);
    expect(await docs.text()).toMatch(/<base href="\/"/); // the Portal

    const admin = await request.get(`${origin}/admin/login`, {
      headers: { Accept: 'text/html' },
    });
    expect(admin.status()).toBe(200);
    expect(await admin.text()).toMatch(/<base href="\/admin\/"/);
  });
});
