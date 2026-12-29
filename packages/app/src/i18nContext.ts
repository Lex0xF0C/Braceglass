import type { MessageParams } from '@braceglass/core';

/** Looks up a message key in the current locale (see `CATALOGS`). */
export type Translate = (key: string, params?: MessageParams) => string;
