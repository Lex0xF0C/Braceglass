import appPackage from '../package.json';

/** Version shown in the status bar and About box (from `packages/app/package.json`). */
export const APP_VERSION: string = appPackage.version;

/** Public source repository, linked from the About box. */
export const SOURCE_URL = 'https://github.com/Lex0xF0C/Braceglass';

/** User documentation (README) in English and Japanese, linked from the About box. */
export const DOCS_URL = `${SOURCE_URL}#readme`;
export const DOCS_URL_JA = `${SOURCE_URL}/blob/main/README.ja.md`;
