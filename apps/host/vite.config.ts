import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import type { ServerResponse } from 'node:http';

/**
 * A dead proxy target used to reach the app as a bare `500` with no body, and the
 * app could only say "Request failed (500)". The host being off is the one failure
 * in development that a sentence can fix, so the proxy names it and the command.
 */
const HOST_DOWN = 'The Node host is not running. Start it with npm run dev:host.';

/**
 * Nostroma web shell.
 *
 * The engine host (server/) owns hardware detection, the model registry and the
 * local inference API. In dev we proxy /api to it so the browser talks to one
 * origin, exactly like the packaged app does.
 */
export default defineConfig({
  plugins: [
    react(),
    {
      // KaTeX's stylesheet names every font three times (woff2, woff, ttf). The app's webviews all read woff2, so the other two are
      // dropped before Vite copies the files: ~300 KB of fonts instead of ~1.1 MB, and none of it loads until an answer has math (#3268).
      name: 'katex-woff2-only',
      enforce: 'pre',
      transform(code, id) {
        if (!id.includes('katex') || !id.split('?')[0].endsWith('.css')) return null;
        return code.replace(/,url\([^)]*\.woff\) format\("woff"\),url\([^)]*\.ttf\) format\("truetype"\)/g, '');
      },
    },
  ],
  server: {
    port: 5199,
    strictPort: true,
    proxy: {
      '/api': {
        target: process.env.NOSTROMA_HOST ?? 'http://127.0.0.1:8791',
        changeOrigin: true,
        ws: true,
        /** Answer a connection the target refused as this sentence, in the shape
         *  the client already reads (`{ error }`). A WebSocket upgrade has no
         *  response to write to, so it is left to close on its own. */
        configure(proxy) {
          proxy.on('error', (_error, _request, response) => {
            const res = response as ServerResponse | undefined;
            if (!res || typeof res.writeHead !== 'function') return;
            if (res.headersSent || res.writableEnded) return;
            res.writeHead(503, { 'content-type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ error: HOST_DOWN, code: 'host-down' }));
          });
        },
      },
    },
  },
  build: {
    target: 'es2022',
    outDir: 'dist',
    sourcemap: true,
    /* `index.html` is the whole app. The pages beside it (nono-stage.html and
       friends) are probe fixtures and never ship. The CI job that measures
       colours against the build opens every fixture the probes name, so
       NOSTROMA_STAGE adds them as entries; a normal build never sets the
       variable, and nothing extra is written. */
    rollupOptions: {
      ...(process.env.NOSTROMA_STAGE
        ? {
            input: {
              main: 'index.html',
              stage: 'nono-stage.html',
              pills: 'status-pills.html',
              badges: 'monitor-badges.html',
            },
          }
        : {}),
      /* React and its scheduler change less often than the app. A chunk of their
         own keeps them in the browser's cache across app deploys; the rest of
         the bundle keeps the dynamic imports it already had. */
      output: {
        manualChunks(id: string) {
          const path = id.replace(/\\/g, '/');
          if (/\/node_modules\/(react|react-dom|scheduler)\//.test(path)) return 'react';
          return undefined;
        },
      },
    },
  },
});
