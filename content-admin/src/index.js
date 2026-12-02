// Worker entry point for kammathan-content-admin (DESIGN.md §2 and §15).
//
// Builds the app from env and keeps it at module scope, so the verifier's JWKS
// cache and the GitHub client live as long as the isolate. Tests never import this
// file; they call createApp from src/app.js directly.

import { createApp } from './app.js';

export { AuditLog } from './audit-do.js';

let cached = null; // { env, app }

export default {
  async fetch(request, env, ctx) {
    if (!cached || cached.env !== env) cached = { env, app: createApp({ env }) };
    // ctx.waitUntil keeps a write running to its end when the client disconnects (src/app.js).
    return cached.app.fetch(request, ctx);
  },
};
