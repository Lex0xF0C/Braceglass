import { describe, expect, it } from 'vitest';
import { detectDraft } from './drafts';
import { schemaCoverage } from './keywords';
import { isCompatible } from './suite';
import {
  instancePointer,
  localSchemaUri,
  splitSummaryIssues,
  validateInstance,
  type LoadedSchema,
} from './validate';

const MAIN = {
  type: 'object',
  properties: {
    a: { type: 'string' },
    b: { $ref: 'common.json#/$defs/n' },
    d: { format: 'date' },
  },
  required: ['c'],
};
const COMMON = { $defs: { n: { type: 'number', minimum: 3 } } };

function schemas(main: unknown = MAIN): LoadedSchema[] {
  // Fresh copies: the validator annotates the schema objects it indexes.
  return [
    { name: 'main.json', value: structuredClone(main) },
    { name: 'common.json', value: structuredClone(COMMON) },
  ];
}

describe('validateInstance', () => {
  it('reports every failing keyword with the instance pointer', () => {
    const result = validateInstance({ a: 1, b: 2, d: 'nope' }, schemas(), {
      draft: '2020-12',
      assertFormat: true,
    });
    expect(result.ok && result.valid).toBe(false);
    if (!result.ok) {
      throw new Error('validation failed to run');
    }
    const { specific, summaries } = splitSummaryIssues(result.issues);
    expect(specific.map((issue) => [issue.pointer, issue.keyword])).toEqual([
      ['', 'required'],
      ['/a', 'type'],
      ['/b', 'minimum'],
      ['/d', 'format'],
    ]);
    expect(summaries).toBe(4);
  });

  it('resolves references only among loaded files', () => {
    const result = validateInstance({ b: 1 }, [{ name: 'main.json', value: { $ref: 'x.json' } }], {
      draft: '2020-12',
      assertFormat: false,
    });
    expect(result).toMatchObject({ ok: false, reason: 'unresolved-ref' });
    if (!result.ok) {
      expect(result.detail).toContain(localSchemaUri('x.json'));
    }
  });

  it('treats format as an annotation when format assertion is off', () => {
    const result = validateInstance({ d: 'nope', c: 1 }, schemas(), {
      draft: '2020-12',
      assertFormat: false,
    });
    expect(result).toMatchObject({ ok: true, valid: true });
    // The shared format table is restored afterwards.
    const again = validateInstance({ d: 'nope', c: 1 }, schemas(), {
      draft: '2020-12',
      assertFormat: true,
    });
    expect(again).toMatchObject({ ok: true, valid: false });
  });

  it('rejects a schema that is not an object or a boolean', () => {
    expect(
      validateInstance(1, [{ name: 's.json', value: [1] }], {
        draft: '7',
        assertFormat: false,
      }),
    ).toMatchObject({ ok: false, reason: 'invalid-schema', detail: 's.json' });
  });
});

describe('helpers', () => {
  it('reads the draft from $schema', () => {
    expect(detectDraft({ $schema: 'https://json-schema.org/draft/2020-12/schema' })).toEqual({
      kind: 'declared',
      draft: '2020-12',
    });
    expect(detectDraft({ $schema: 'http://json-schema.org/draft-04/schema#' })).toMatchObject({
      draft: '4',
    });
    expect(detectDraft({ $schema: 'http://json-schema.org/draft-06/schema#' })).toMatchObject({
      kind: 'approximated',
      draft: '7',
    });
    expect(detectDraft({ $schema: 'urn:example' })).toMatchObject({ kind: 'unknown' });
    expect(detectDraft({})).toEqual({ kind: 'missing' });
  });

  it('decodes instance locations, including percent-encoded lone surrogates', () => {
    expect(instancePointer('#/a~1b/c%20d/%E2%82%AC')).toBe('/a~1b/c d/€');
    expect(instancePointer('#/%ED%A0%80x')).toBe('/\ud800x');
  });

  it('lists unknown keywords and formats without a checker', () => {
    expect(
      schemaCoverage([
        { properties: { a: { format: 'iri', 'x-ui': 1 } }, items: [{ format: 'date' }] },
      ]),
    ).toEqual({ unknownKeywords: ['x-ui'], uncheckedFormats: ['iri'] });
  });

  it('applies the suite compatibility rules', () => {
    expect(isCompatible(undefined, '4')).toBe(true);
    expect(isCompatible('7', '4')).toBe(false);
    expect(isCompatible('6,<=7', '7')).toBe(true);
    expect(isCompatible('6,<=7', '2019-09')).toBe(false);
    expect(isCompatible('=2020', '2020-12')).toBe(true);
    expect(isCompatible('<=3,7', '4')).toBe(false);
    expect(isCompatible('<=3,7', '2019-09')).toBe(true);
  });
});
