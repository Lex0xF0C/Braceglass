import { describe, expect, it } from 'vitest';
import { compileIRegexp } from './iregexp';
import { nodePointer } from './navigate';
import { parseJson, type FormatHint } from './parse';
import { evaluateJsonPath, parseJsonPath } from './query';

function pointers(source: string, query: string, format: FormatHint = 'auto'): string[] {
  const doc = parseJson(source, { format });
  const parsed = parseJsonPath(query);
  if (!doc.ok || !parsed.ok) {
    throw new Error('parse failed');
  }
  const result = evaluateJsonPath(doc.index, source, parsed.query);
  if (!result.ok) {
    throw new Error('budget');
  }
  return result.nodes.map((id) => nodePointer(doc.index, source, id));
}

describe('parseJsonPath', () => {
  it('reports the kind and position of an error', () => {
    expect(parseJsonPath('$.a b')).toEqual({ ok: false, error: { code: 'trailing', position: 3 } });
    expect(parseJsonPath('$[01]')).toMatchObject({ error: { code: 'syntax', position: 2 } });
    expect(parseJsonPath('$[9007199254740992]')).toMatchObject({
      error: { code: 'integer-range' },
    });
    expect(parseJsonPath('$[?foo(@)]')).toMatchObject({ error: { code: 'unknown-function' } });
    expect(parseJsonPath('$[?length(@.a, 1) == 1]')).toMatchObject({
      error: { code: 'function-arity' },
    });
    expect(parseJsonPath('$[?count(1) == 1]')).toMatchObject({
      error: { code: 'function-argument' },
    });
    expect(parseJsonPath('$[?length(@.a)]')).toMatchObject({ error: { code: 'function-result' } });
    expect(parseJsonPath('$[?@.* == 1]')).toMatchObject({ error: { code: 'not-singular' } });
    expect(parseJsonPath('$[?(@.a) == 1]')).toMatchObject({ ok: false });
  });

  it('accepts blank space where RFC 9535 allows it', () => {
    expect(parseJsonPath('$ .a [ 0 , 1 ]').ok).toBe(true);
    expect(parseJsonPath('$[? @.a == 1 && ! @.b ]').ok).toBe(true);
    expect(parseJsonPath(' $').ok).toBe(false);
    expect(parseJsonPath('$. a').ok).toBe(false);
  });
});

describe('evaluateJsonPath', () => {
  const doc = '{"store": {"books": [{"t": "A", "p": 8.95}, {"t": "B", "p": 12}], "open": true}}';

  it('selects by name, index, slice, wildcard, descendants, and filters', () => {
    expect(pointers(doc, '$.store.books[0].t')).toEqual(['/store/books/0/t']);
    expect(pointers(doc, '$.store.books[-1]')).toEqual(['/store/books/1']);
    expect(pointers(doc, '$.store.books[::-1]')).toEqual(['/store/books/1', '/store/books/0']);
    expect(pointers(doc, '$.store.*')).toEqual(['/store/books', '/store/open']);
    expect(pointers(doc, '$..t')).toEqual(['/store/books/0/t', '/store/books/1/t']);
    expect(pointers(doc, '$.store.books[?@.p < 10]')).toEqual(['/store/books/0']);
    expect(pointers(doc, "$..books[?match(@.t, '[A-Z]') && @.p >= 12]")).toEqual([
      '/store/books/1',
    ]);
    expect(pointers(doc, '$[?count(@.books[*]) == 2]')).toEqual(['/store']);
  });

  it('selects every member with a duplicated name', () => {
    expect(pointers('{"a": 1, "a": 2}', '$.a')).toEqual(['/a', '/a']);
  });

  it('treats JSON Lines records as the items of the root', () => {
    expect(pointers('{"id": 1}\n{"id": 2}\n', '$[?@.id > 1]', 'jsonl')).toEqual(['/1']);
  });

  it('stops when the step budget is spent', () => {
    const source = JSON.stringify(Array.from({ length: 50 }, (_, i) => ({ i })));
    const parsed = parseJson(source);
    const query = parseJsonPath('$..*');
    if (!parsed.ok || !query.ok) {
      throw new Error('parse failed');
    }
    expect(evaluateJsonPath(parsed.index, source, query.query, { maxSteps: 10 })).toEqual({
      ok: false,
      reason: 'budget',
    });
  });
});

describe('compileIRegexp', () => {
  it('translates I-Regexp to an ECMAScript regular expression', () => {
    expect(compileIRegexp('a.c', true)?.test('abc')).toBe(true);
    expect(compileIRegexp('a.c', true)?.test('a\nc')).toBe(false);
    expect(compileIRegexp('b', true)?.test('abc')).toBe(false);
    expect(compileIRegexp('b', false)?.test('abc')).toBe(true);
    expect(compileIRegexp('\\p{Lu}+', true)?.test('ABC')).toBe(true);
    expect(compileIRegexp('[a-c-]{2,3}', true)?.test('a-c')).toBe(true);
    // "^" and "$" are ordinary characters in I-Regexp.
    expect(compileIRegexp('^$', true)?.test('^$')).toBe(true);
  });

  it('rejects patterns outside the I-Regexp grammar', () => {
    for (const pattern of ['(?:a)', 'a{2,1}', '\\d', '[]', 'a)', '\\p{Xx}', '[a-]b-]', '\\w']) {
      expect(compileIRegexp(pattern, true)).toBeNull();
    }
  });
});
