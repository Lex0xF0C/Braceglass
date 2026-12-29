import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { build as viteBuild, resolveConfig } from 'vite';
import { describe, expect, it } from 'vitest';
import {
  applyServeCspToHtml,
  buildServeCsp,
  createBraceglassViteConfig,
  PRODUCTION_CSP,
} from '../vite.config';

const INDEX_HTML_PATH = resolve(process.cwd(), 'packages/app/index.html');

function extractCspMetaContent(html) {
  const tagMatch = /<meta\b[^>]*http-equiv=["']Content-Security-Policy["'][^>]*>/i.exec(html);
  if (!tagMatch) {
    return null;
  }
  const contentMatch = /\bcontent=(?:"([^"]*)"|'([^']*)')/i.exec(tagMatch[0]);
  return contentMatch?.[1] ?? contentMatch?.[2] ?? null;
}

describe('dev/prod CSP separation (ADR-0001)', () => {
  it('keeps the canonical strict CSP in packages/app/index.html source', () => {
    const sourceHtml = readFileSync(INDEX_HTML_PATH, 'utf8');
    expect(extractCspMetaContent(sourceHtml)).toBe(PRODUCTION_CSP);
    expect(sourceHtml).not.toContain('unsafe-inline');
    expect(sourceHtml).not.toContain("'unsafe-eval'");
    expect(sourceHtml).not.toContain('csp-nonce');
  });

  it('builds dist/index.html with the exact production CSP and relative asset URLs', async () => {
    const tempOutDir = mkdtempSync(join(tmpdir(), 'braceglass-csp-build-'));
    try {
      const prodConfig = createBraceglassViteConfig({ command: 'build' });
      expect(prodConfig.html).toBeUndefined();
      // Production builds carry only the offline service worker plugin (ADR-0004), never the dev CSP one.
      expect((prodConfig.plugins ?? []).map((plugin) => plugin.name)).toEqual([
        'braceglass-offline-sw',
      ]);

      await viteBuild({
        ...prodConfig,
        configFile: false,
        logLevel: 'silent',
        build: {
          ...prodConfig.build,
          outDir: tempOutDir,
          emptyOutDir: true,
        },
      });

      const builtHtml = readFileSync(join(tempOutDir, 'index.html'), 'utf8');
      expect(extractCspMetaContent(builtHtml)).toBe(PRODUCTION_CSP);
      expect(builtHtml).not.toContain('unsafe-inline');
      expect(builtHtml).not.toContain("'unsafe-eval'");
      expect(builtHtml).not.toContain('nonce-');
      expect(builtHtml).not.toContain('ws:');
      // Sub-path deployment (e.g. /Braceglass/) needs relative URLs, never root-absolute ones.
      expect(builtHtml).not.toMatch(/\s(?:src|href)="\/(?!\/)/);
      expect(builtHtml).toMatch(/<script type="module" crossorigin src="\.\/assets\/[^"]+\.js">/);
      // No inline <script> or <style> blocks: everything must come from 'self'.
      expect(builtHtml).not.toMatch(/<script(?![^>]*\bsrc=)[^>]*>/);
      expect(builtHtml).not.toMatch(/<style\b/);
    } finally {
      rmSync(tempOutDir, { recursive: true, force: true });
    }
  }, 60_000);

  it('adds a per-process nonce and ws:/wss: only in serve mode, never unsafe-inline or unsafe-eval', async () => {
    const serveConfig = createBraceglassViteConfig({ command: 'serve' });
    const nonce = serveConfig.html?.cspNonce;
    expect(typeof nonce).toBe('string');
    expect(nonce?.length).toBeGreaterThanOrEqual(16);

    const resolvedServe = await resolveConfig(serveConfig, 'serve');
    expect(resolvedServe.html?.cspNonce).toBe(nonce);

    const resolvedBuild = await resolveConfig(
      createBraceglassViteConfig({ command: 'build' }),
      'build',
    );
    expect(resolvedBuild.html?.cspNonce).toBeUndefined();

    const sourceHtml = readFileSync(INDEX_HTML_PATH, 'utf8');
    const servedCsp = extractCspMetaContent(applyServeCspToHtml(sourceHtml, nonce));
    expect(servedCsp).toBe(buildServeCsp(nonce));
    expect(servedCsp).toContain(`'nonce-${nonce}'`);
    expect(servedCsp).toContain('ws:');
    expect(servedCsp).not.toContain('unsafe-inline');
    expect(servedCsp).not.toContain("'unsafe-eval'");
  });
});
