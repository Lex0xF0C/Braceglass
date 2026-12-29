/** JSON Schema drafts in scope (AGENTS.md §8) and how a schema declares one. */

export type SchemaDraft = '2020-12' | '2019-09' | '7' | '4';

export const SCHEMA_DRAFTS: readonly SchemaDraft[] = ['2020-12', '2019-09', '7', '4'];

/** Draft names as `@cfworker/json-schema` takes them. */
export const DRAFT_TO_VALIDATOR: Readonly<Record<SchemaDraft, '4' | '7' | '2019-09' | '2020-12'>> =
  {
    '2020-12': '2020-12',
    '2019-09': '2019-09',
    '7': '7',
    '4': '4',
  };

export type DraftDetection =
  | { readonly kind: 'declared'; readonly draft: SchemaDraft }
  /** draft-06 is validated with the draft-07 rules, which only add keywords. */
  | { readonly kind: 'approximated'; readonly draft: SchemaDraft; readonly declared: string }
  | { readonly kind: 'unknown'; readonly declared: string }
  | { readonly kind: 'missing' };

const KNOWN: readonly (readonly [RegExp, SchemaDraft])[] = [
  [/^https?:\/\/json-schema\.org\/draft\/2020-12\/schema#?$/, '2020-12'],
  [/^https?:\/\/json-schema\.org\/draft\/2019-09\/schema#?$/, '2019-09'],
  [/^https?:\/\/json-schema\.org\/draft-07\/schema#?$/, '7'],
  [/^https?:\/\/json-schema\.org\/draft-04\/schema#?$/, '4'],
];

/** Reads the draft from a schema's `$schema` keyword. */
export function detectDraft(schema: unknown): DraftDetection {
  if (typeof schema !== 'object' || schema === null || Array.isArray(schema)) {
    return { kind: 'missing' };
  }
  const declared = (schema as Record<string, unknown>)['$schema'];
  if (typeof declared !== 'string') {
    return { kind: 'missing' };
  }
  for (const [pattern, draft] of KNOWN) {
    if (pattern.test(declared)) {
      return { kind: 'declared', draft };
    }
  }
  if (/^https?:\/\/json-schema\.org\/draft-06\/schema#?$/.test(declared)) {
    return { kind: 'approximated', draft: '7', declared };
  }
  return { kind: 'unknown', declared };
}
