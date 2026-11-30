#!/usr/bin/env node
/**
 * `npm run dev:host`: the host on its own, for the two-terminal loop.
 *
 * The UI is served by Vite on :5199 and proxies `/api` here, so its requests
 * carry the Vite origin. The API guard allows this app's own origin by host and
 * port and refuses every other one, so the dev origin is named here instead of
 * being assumed. Whatever `NOSTROMA_ALLOWED_ORIGINS` already says is kept.
 */
const VITE = 'http://127.0.0.1:5199,http://localhost:5199';
const named = process.env.NOSTROMA_ALLOWED_ORIGINS;
process.env.NOSTROMA_ALLOWED_ORIGINS = named ? `${named},${VITE}` : VITE;
await import('../server/index.mjs');
