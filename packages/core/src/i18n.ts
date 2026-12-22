/** Locales the user interface ships with. English is the source of truth (AGENTS.md §4.3). */
export const SUPPORTED_LOCALES = ['en', 'ja'] as const;

export type LocaleCode = (typeof SUPPORTED_LOCALES)[number];

/** A flat message catalog: semantic key to message text with `{name}` placeholders. */
export type MessageCatalog = Readonly<Record<string, string>>;

/** Values that can fill a `{name}` placeholder. Numbers are formatted by the caller with `Intl`. */
export type MessageParams = Readonly<Record<string, string | number>>;

/**
 * Picks the first supported locale from a list of BCP 47 language tags, such as
 * `navigator.languages`. Matching is by primary language subtag; falls back to English.
 */
export function resolveLocale(preferred: readonly string[]): LocaleCode {
  for (const tag of preferred) {
    const primary = tag.trim().toLowerCase().split('-')[0];
    const match = SUPPORTED_LOCALES.find((code) => code === primary);
    if (match) {
      return match;
    }
  }
  return 'en';
}

/**
 * Looks up `key` in `catalog`, falling back to `fallback` and then to the key itself so that a
 * missing translation is visible rather than blank. Placeholders without a value are left as is.
 */
export function formatMessage(
  catalog: MessageCatalog,
  key: string,
  params: MessageParams = {},
  fallback?: MessageCatalog,
): string {
  const template = catalog[key] ?? fallback?.[key] ?? key;
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (whole, name: string) => {
    const value = params[name];
    return value === undefined ? whole : String(value);
  });
}
