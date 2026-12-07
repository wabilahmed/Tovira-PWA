import { defineConfig, type Plugin } from 'vite';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { manifest } from './src/pwa/manifest.js';

// Proxy the API so the PWA calls it same-origin (the session cookie rides along).
// Target is the API container in Docker (http://api:3001) or localhost in bare dev.
const apiTarget = process.env.VITE_API_PROXY ?? 'http://localhost:3001';
// The PWA calls the whole API under /api/* (matching the single CloudFront
// behavior in prod); the API server strips the prefix. One rule covers every
// route — no per-endpoint list to keep in sync.
const apiRoutes = ['/api'];

const html = (p: string): string => fileURLToPath(new URL(p, import.meta.url));

// The prerendered marketing pages (static HTML, no app code) live at these paths;
// everything else is the SPA (app.html). Kept in one place so the dev fallback and
// the service-worker routing agree.
// [P89 · owner, Prompt 86] + the seven game pages
export const GAME_SLUGS = ['property', 'insurance', 'wealth', 'b2b', 'luxury', 'recruitment'];
// [P98 · owner, Prompt 93] + /install
const MARKETING_PATHS = ['/', '/privacy', '/terms', '/install', '/game', ...GAME_SLUGS.map((s) => `/game/${s}`)];
const isMarketing = (pathname: string): boolean => {
  const p = pathname.replace(/\/index\.html$/, '').replace(/\/$/, '') || '/';
  return MARKETING_PATHS.includes(p);
};

// Dev only: Vite serves each MPA entry by path, but has no SPA fallback for the
// app's client-side routes (/clients, /reset-password, …). Rewrite any non-file
// HTML navigation that isn't a marketing route to /app.html so the SPA loads,
// mirroring what the service worker + CloudFront do in production.
function appFallback(): Plugin {
  type Req = { url?: string; method?: string; headers: { accept?: string } };
  const isHtmlNav = (req: Req): boolean => req.method === 'GET' && (req.headers.accept ?? '').includes('text/html');
  // [P89 · owner, Prompt 86] a game page by its clean address (/game/property) is its index.html, as in production
  const gamePage = (req: Req, url: string): boolean => {
    // any client, as CloudFront does; a file address (/game/index.html) is served as it is
    if (req.method !== 'GET' || url.endsWith('.html') || !isMarketing(url) || !/^\/(game|install)(\/|$)/.test(url)) return false;
    req.url = url.replace(/\/$/, '') + '/index.html';
    return true;
  };
  return {
    name: 'tovira-app-fallback',
    configureServer(server) {
      server.middlewares.use((req, _res, next) => {
        const url = (req.url ?? '/').split('?')[0]!;
        const looksLikeFile = /\.[a-z0-9]+$/i.test(url) && !url.endsWith('.html');
        if (gamePage(req, url)) return next();
        if (isHtmlNav(req) && !looksLikeFile && !isMarketing(url) && url !== '/app.html') {
          req.url = '/app.html';
        }
        next();
      });
    },
    configurePreviewServer(server) {
      server.middlewares.use((req, _res, next) => { gamePage(req, (req.url ?? '/').split('?')[0]!); next(); });
    },
  };
}

export default defineConfig({
  appType: 'mpa', // multiple HTML entries; the plugin above handles the SPA fallback
  build: {
    rollupOptions: {
      input: {
        app: html('./app.html'),
        landing: html('./index.html'),
        privacy: html('./privacy/index.html'),
        terms: html('./terms/index.html'),
        install: html('./install/index.html'),
        game: html('./game/index.html'),
        ...Object.fromEntries(GAME_SLUGS.map((s) => [`game-${s}`, html(`./game/${s}/index.html`)])),
      },
    },
  },
  plugins: [
    appFallback(),
    react(),
    VitePWA({
      // injectManifest: a custom worker (src/pwa/sw.ts) so we can handle the
      // Android share-target POST + route marketing vs app. It still precaches +
      // SPA-falls-back (now to app.html) + auto-updates.
      strategies: 'injectManifest',
      srcDir: 'src/pwa',
      registerType: 'autoUpdate',
      injectRegister: null, // we register manually (registerServiceWorker.ts)
      filename: 'sw.ts',
      manifest: {
        ...manifest,
        icons: manifest.icons.map((icon) => ({ ...icon })),
        share_target: {
          ...manifest.share_target,
          params: {
            ...manifest.share_target.params,
            files: manifest.share_target.params.files.map((f) => ({ ...f, accept: [...f.accept] })),
          },
        },
      },
      injectManifest: {
        globPatterns: ['**/*.{js,css,html,ico,png,svg,webmanifest}'],
        // [P89] share images are for link previews, never needed offline
        globIgnores: ['**/og*.png'],
      },
      devOptions: { enabled: false },
    }),
  ],
  server: {
    host: true,
    port: 5173,
    watch: { usePolling: true },
    proxy: Object.fromEntries(apiRoutes.map((route) => [route, { target: apiTarget, changeOrigin: true }])),
  },
});
