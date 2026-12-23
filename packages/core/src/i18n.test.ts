import { describe, expect, it } from 'vitest';
import { formatMessage, resolveLocale } from './i18n';

describe('resolveLocale', () => {
  it('matches by primary language subtag in preference order', () => {
    expect(resolveLocale(['ja-JP', 'en-US'])).toBe('ja');
    expect(resolveLocale(['EN-gb', 'ja'])).toBe('en');
  });

  it('skips unsupported languages and falls back to English', () => {
    expect(resolveLocale(['fr-FR', 'ja'])).toBe('ja');
    expect(resolveLocale(['de'])).toBe('en');
    expect(resolveLocale([])).toBe('en');
  });
});

describe('formatMessage', () => {
  const en = { 'status.size': '{count} bytes', 'app.title': 'Braceglass' };
  const ja = { 'status.size': '{count} バイト' };

  it('fills placeholders', () => {
    expect(formatMessage(ja, 'status.size', { count: '1,024' })).toBe('1,024 バイト');
  });

  it('falls back to the fallback catalog, then to the key', () => {
    expect(formatMessage(ja, 'app.title', {}, en)).toBe('Braceglass');
    expect(formatMessage(ja, 'missing.key', {}, en)).toBe('missing.key');
  });

  it('leaves placeholders without a value untouched', () => {
    expect(formatMessage(en, 'status.size')).toBe('{count} bytes');
  });
});
