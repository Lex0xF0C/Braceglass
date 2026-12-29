import { defineConfig, type ConfigEnv, type Plugin, type UserConfig } from 'vite';

/**
 * The canonical production Content Security Policy. It must match the `<meta>` tag in
 * `packages/app/index.html` exactly. `'unsafe-eval'` is never allowed (AGENTS.md §4.2), which is
 * why code-generating libraries such as Ajv are excluded. `'wasm-unsafe-eval'` is kept so that a
 * WebAssembly component can be added later without loosening JavaScript evaluation.
 */
export const PRODUCTION_CSP =
  "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'self';";

function generateDevNonce(): string {
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary);
}

/**
 * Builds the dev-server-only CSP string for `vite serve`: keeps the production `script-src`,
 * authorizes Vite's injected `<style>` elements with a per-process nonce, and permits HMR
 * WebSockets without `'unsafe-inline'` or `'unsafe-eval'`.
 */
export function buildServeCsp(nonce: string): string {
  if (!nonce || /['"\s;]/.test(nonce)) {
    throw new Error('Invalid CSP nonce value.');
  }
  return `default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'nonce-${nonce}'; connect-src 'self' ws: wss:; img-src 'self' data:; object-src 'none'; base-uri 'self';`;
}

/**
 * Replaces the canonical production CSP inside served HTML during `vite serve`.
 * Never invoked during `vite build`.
 */
export function applyServeCspToHtml(html: string, nonce: string): string {
  if (!html.includes(PRODUCTION_CSP)) {
    throw new Error('Canonical production CSP meta tag not found in HTML source.');
  }
  return html.replace(PRODUCTION_CSP, buildServeCsp(nonce));
}

export function createDevCspPlugin(nonce: string): Plugin {
  return {
    name: 'braceglass-dev-csp',
    apply: 'serve',
    transformIndexHtml: {
      order: 'pre',
      handler(html) {
        return applyServeCspToHtml(html, nonce);
      },
    },
  };
}

/**
 * Offline support (copied from XMLens `vite.config.ts`, MIT, same maintainer; XMLens ADR-0021).
 *
 * Generates the offline service worker (`dist/sw.js`). Pure: takes the cache name and the list of
 * same-origin build outputs (paths relative to the worker) and returns the worker source.
 *
 * Rules (ADR-0004): same-origin GET only, no third-party hosts, never touch `plugins/` (kept from
 * XMLens for parity; Braceglass has no plugins), cache-first for precached build outputs,
 * navigations fall back to the cached app shell, and old `braceglass-` caches are removed on activate.
 */
export function buildServiceWorkerSource(options: {
  readonly cacheName: string;
  readonly urls: readonly string[];
}): string {
  const { cacheName, urls } = options;
  if (!/^braceglass-[a-z0-9-]+$/.test(cacheName)) {
    throw new Error(`Invalid cache name: ${cacheName}`);
  }
  const safe = urls.filter((u: string) => !u.split('/').includes('plugins'));
  return `/* Braceglass offline service worker (generated at build time; see ADR-0004). */
const CACHE = ${JSON.stringify(cacheName)};
const PRECACHE = ${JSON.stringify(safe)};

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(PRECACHE.map((u) => new Request(u, { cache: 'reload' }))))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k.startsWith('braceglass-') && k !== CACHE).map((k) => caches.delete(k))),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') {
    return;
  }
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || url.pathname.split('/').includes('plugins')) {
    return;
  }
  event.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const hit = await cache.match(request, {
        ignoreSearch: request.mode === 'navigate',
        ignoreVary: true,
      });
      if (hit) {
        return hit;
      }
      try {
        return await fetch(request);
      } catch (error) {
        if (request.mode === 'navigate') {
          const shell = await cache.match(new URL('./index.html', self.location.href).href);
          if (shell) {
            return shell;
          }
        }
        throw error;
      }
    }),
  );
});
`;
}

/**
 * Emits `sw.js` (offline support, ADR-0004) listing every build output plus the manifest and icon.
 * The cache name is derived from the content hash, so each deployment installs a fresh cache.
 */
export function createOfflineServiceWorkerPlugin(): Plugin {
  return {
    name: 'braceglass-offline-sw',
    apply: 'build',
    enforce: 'post',
    async generateBundle(_options, bundle) {
      const encoder = new TextEncoder();
      const parts: Uint8Array[] = [];
      const urls = new Set<string>([
        './',
        'manifest.webmanifest',
        'icon.svg',
        'THIRD_PARTY_NOTICES.md',
      ]);
      for (const name of Object.keys(bundle).sort()) {
        const item = bundle[name];
        if (item === undefined) {
          continue;
        }
        urls.add(name);
        parts.push(encoder.encode(name));
        parts.push(
          item.type === 'chunk' ? encoder.encode(item.code) : encoder.encode(String(item.source)),
        );
      }
      const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
      let at = 0;
      for (const part of parts) {
        all.set(part, at);
        at += part.length;
      }
      const digest = await globalThis.crypto.subtle.digest('SHA-256', all);
      const hex = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
      const cacheName = `braceglass-${hex.slice(0, 16)}`;
      this.emitFile({
        type: 'asset',
        fileName: 'sw.js',
        source: buildServiceWorkerSource({ cacheName, urls: [...urls] }),
      });
    },
  };
}

export function createBraceglassViteConfig(env: Pick<ConfigEnv, 'command'>): UserConfig {
  const isServe = env.command === 'serve';
  const devNonce = isServe ? generateDevNonce() : undefined;

  return {
    root: 'packages/app',
    // Relative base so the same build works at the site root and under a sub-path such as
    // https://<owner>.github.io/Braceglass/.
    base: './',
    cacheDir: '../../node_modules/.vite',
    ...(devNonce
      ? {
          html: { cspNonce: devNonce },
          plugins: [createDevCspPlugin(devNonce)],
        }
      : { plugins: [createOfflineServiceWorkerPlugin()] }),
    build: {
      outDir: '../../dist',
      emptyOutDir: true,
    },
    worker: { format: 'es' },
    server: {
      host: '0.0.0.0',
      port: 3000,
      allowedHosts: true,
    },
    preview: {
      host: '0.0.0.0',
      port: 3000,
    },
  };
}

export default defineConfig((env) => createBraceglassViteConfig(env));
