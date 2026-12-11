// Development front door (`nx serve web-portal`, http://localhost:4200).
//
// One browser origin for Portal, Admin and the Web API, as in production, so
// they share the HttpOnly refresh cookie, BroadcastChannel, Web Locks and
// localStorage. Rules are tried in order, before the Portal's own files and
// its SPA fallback:
//
//   /api, /api/*      → the Web API (http://localhost:5252), path unchanged
//   /admin, /admin/*  → the Admin dev server (http://localhost:4300, base /admin/)
//   anything else     → the Portal
//
// No `changeOrigin`: the API must see the browser's own Origin and Host
// (http://localhost:4200), which its Development settings allow. Requests and
// responses pass through unchanged (method, body, Cookie, Origin,
// Sec-Fetch-*, X-FP-Client, Authorization, Set-Cookie).

import { Agent } from 'node:http';

const API = 'http://localhost:5252';
const ADMIN = 'http://localhost:4300';

// Reuse upstream connections. Without an agent the proxy opens a new TCP
// connection per request (`Connection: close`); a page load of the Admin dev
// build is hundreds of requests, and on Windows that churn left thousands of
// sockets in TIME_WAIT and intermittently crashed the Portal dev server.
// `autoSelectFamily: false` connects to the first address `localhost`
// resolves to, the one the dev servers bind, instead of racing ::1 and
// 127.0.0.1 on every connection. Headers and bodies pass through unchanged.
const upstream = () => new Agent({ keepAlive: true, autoSelectFamily: false });

// No CORS on the API. The Angular dev server enables Vite's CORS middleware
// with `origin: true`: it runs before this proxy and reflects any request
// Origin in `Access-Control-Allow-Origin` (and, on preflights, -Methods and
// -Headers). The API is same-origin only and sends no CORS headers itself, so
// /api responses must carry none: they are removed from the response before
// proxying (which also covers the proxy's own error responses) and from the
// upstream response before its headers are copied. Portal and Admin pages are
// unaffected; request headers (Origin, Sec-Fetch-*, …) pass through unchanged.
const isCorsHeader = (name) => name.toLowerCase().startsWith('access-control-');
function removeCorsHeaders(res) {
  for (const name of res.getHeaderNames()) {
    if (isCorsHeader(name)) {
      res.removeHeader(name);
    }
  }
}

export default {
  // `/api` and `/api/…` only: not `/api-docs` or `/apiary`.
  '^/api(?:[/?#]|$)': {
    target: API,
    secure: false,
    agent: upstream(),
    bypass(req, res) {
      if (res) {
        removeCorsHeaders(res);
      }
      return undefined; // always proxy
    },
    configure(proxy) {
      proxy.on('proxyRes', (proxyRes, req, res) => {
        for (const name of Object.keys(proxyRes.headers)) {
          if (isCorsHeader(name)) {
            delete proxyRes.headers[name];
          }
        }
        removeCorsHeaders(res);
      });
    },
  },
  // `/admin` and `/admin/…` only: not `/administrator`.
  '^/admin(?:[/?#]|$)': {
    target: ADMIN,
    secure: false,
    agent: upstream(),
    // The Admin dev server's live-reload WebSocket (ws://localhost:4200/admin/).
    ws: true,
    bypass(req, res) {
      // `/admin` → `/admin/`: the Admin app is served under its base href.
      const url = new URL(req.url ?? '/', 'http://localhost');
      if (url.pathname === '/admin' && res) {
        res.writeHead(302, { Location: `/admin/${url.search}` });
        res.end();
        return req.url;
      }
      return undefined;
    },
  },
};
