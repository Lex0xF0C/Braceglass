import AxeBuilder from '@axe-core/playwright';
import { expect, type Download, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import enCatalog from '../../locales/en.json' with { type: 'json' };
import jaCatalog from '../../locales/ja.json' with { type: 'json' };

export type LocaleCode = 'en' | 'ja';
export type MessageKey = keyof typeof enCatalog;

const CATALOGS: Readonly<Record<LocaleCode, Readonly<Record<string, string>>>> = {
  en: enCatalog,
  ja: jaCatalog,
};

/** Same placeholder rules as `formatMessage` in packages/core. */
export function t(
  locale: LocaleCode,
  key: MessageKey,
  params?: Readonly<Record<string, string | number>>,
): string {
  const template = CATALOGS[locale][key] ?? enCatalog[key];
  return template.replace(/\{(\w+)\}/g, (whole, name: string) => {
    const value = params?.[name];
    return value === undefined ? whole : String(value);
  });
}

export function fixture(name: string): string {
  return fileURLToPath(new URL(`../fixtures/${name}`, import.meta.url));
}

/** Opens the app with a fixed UI language and collects CSP violations. */
export async function openApp(page: Page, locale: LocaleCode = 'en'): Promise<string[]> {
  const violations: string[] = [];
  await page.addInitScript((lang) => {
    Object.defineProperty(navigator, 'languages', { get: () => [lang] });
    document.addEventListener('securitypolicyviolation', (event) => {
      (window as unknown as { __csp?: string[] }).__csp ??= [];
      (window as unknown as { __csp: string[] }).__csp.push(
        `${event.violatedDirective} ${event.blockedURI}`,
      );
    });
  }, locale);
  page.on('console', (message) => {
    if (message.type() === 'error' && /Content Security Policy/i.test(message.text())) {
      violations.push(message.text());
    }
  });
  await page.goto('./');
  await expect(page.locator('.titlebar-name')).toHaveText('Braceglass');
  return violations;
}

export async function cspViolations(page: Page): Promise<string[]> {
  return page.evaluate(() => (window as unknown as { __csp?: string[] }).__csp ?? []);
}

export async function openFixture(page: Page, name: string): Promise<void> {
  await page.getByTestId('file-input').setInputFiles(fixture(name));
}

export function isFirefox(page: Page): boolean {
  return page.context().browser()?.browserType().name() === 'firefox';
}

/**
 * axe crashes the Firefox page on the Convert tab once a converted document is open (CI,
 * 2026-12-30; the cause was not found, and excluding the textarea did not help). Chromium and
 * WebKit check the same state.
 */
export async function expectNoAxeViolationsExceptFirefox(page: Page): Promise<void> {
  if (!isFirefox(page)) {
    await expectNoAxeViolations(page);
  }
}

export async function expectNoAxeViolations(page: Page): Promise<void> {
  let builder = new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag22aa']);
  if (page.context().browser()?.browserType().name() === 'firefox') {
    // axe crashed the Firefox page while analysing the charts' SVG text (CI, 2026-12-29). The
    // charts are images with a title and a table alternative; Chromium and WebKit still check them.
    builder = builder.exclude('svg[role="img"]');
  }
  if (page.context().browser()?.browserType().name() === 'webkit') {
    // WebKit does not report the editor's contenteditable text area as focusable, so axe flags the
    // editor's scroller once the text overflows (CI, 2026-12-30). The text area is a tab stop in
    // every browser; Chromium and Firefox still run this rule.
    builder = builder.disableRules(['scrollable-region-focusable']);
  }
  const results = await builder.analyze();
  expect(
    results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`),
  ).toEqual([]);
}

/** The editor's text, read from CodeMirror's DOM lines (only the rendered part for big files). */
export function editorContent(page: Page) {
  return page.getByTestId('editor').locator('.cm-content');
}

/** Text of a downloaded file, decoded as UTF-8 (a byte order mark is kept). */
export async function downloadedText(download: Download): Promise<string> {
  return new TextDecoder('utf-8', { ignoreBOM: true }).decode(
    await readFile(await download.path()),
  );
}
