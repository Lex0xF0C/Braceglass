import { describe, expect, it } from 'vitest';
import { DocumentEngine, decodeUtf8 } from './engine';

const SOURCE = '{"a": [10, 20, 30], "b": {"c": {"d": true}}, "e": "x"}';

function openText(engine: DocumentEngine, text: string) {
  const summary = engine.open({ type: 'text', text }, 'auto');
  if (!summary.ok) {
    throw new Error(`parse failed: ${JSON.stringify(summary.diagnostics)}`);
  }
  return summary;
}

describe('DocumentEngine', () => {
  it('opens a document with the root expanded', () => {
    const engine = new DocumentEngine();
    const summary = openText(engine, SOURCE);
    expect(summary.format).toBe('json');
    expect(summary.visibleRows).toBe(4);
    const window = engine.window(0, 10);
    expect(window.rows.map((r) => [r.level, r.key, r.childCount, r.expanded])).toEqual([
      [1, null, 3, true],
      [2, 'a', 3, false],
      [2, 'b', 1, false],
      [2, 'e', 0, false],
    ]);
    expect(window.rows[3]).toMatchObject({ preview: '"x"', posInSet: 3, setSize: 3 });
  });

  it('expands and collapses, keeping row positions consistent', () => {
    const engine = new DocumentEngine();
    openText(engine, SOURCE);
    expect(engine.toggle(1, true)).toBe(7);
    const rows = engine.window(0, 20).rows;
    expect(rows.map((r) => r.key ?? r.index)).toEqual([null, 'a', 0, 1, 2, 'b', 'e']);
    expect(rows[3]).toMatchObject({ preview: '20', level: 3, posInSet: 2, setSize: 3 });
    expect(engine.window(5, 2).rows.map((r) => r.key)).toEqual(['b', 'e']);
    expect(engine.toggle(1, false)).toBe(4);
    // Scalars cannot be expanded.
    expect(engine.toggle(2, true)).toBe(4);
  });

  it('locates the node at a caret offset and reveals it in the tree', () => {
    const engine = new DocumentEngine();
    openText(engine, SOURCE);
    const location = engine.locateOffset(SOURCE.indexOf('true'), true);
    expect(location).toMatchObject({
      pointer: '/b/c/d',
      jsonPath: "$['b']['c']['d']",
      start: SOURCE.indexOf('true'),
      end: SOURCE.indexOf('true') + 4,
      keyStart: SOURCE.indexOf('"d"'),
      row: 4,
      visibleRows: 6,
    });
    expect(location?.path.map((p) => p.label)).toEqual(['', 'b', 'c', 'd']);
    expect(engine.window(4, 1).rows[0]?.key).toBe('d');
  });

  it('reports a row of -1 when the node is hidden and not revealed', () => {
    const engine = new DocumentEngine();
    openText(engine, SOURCE);
    expect(engine.locatePointer('/a/2', false)?.row).toBe(-1);
    expect(engine.locatePointer('/a/2', true)?.row).toBe(4);
    expect(engine.locatePointer('/missing', true)).toBeNull();
  });

  it('restores expanded nodes by pointer after the text changes', () => {
    const engine = new DocumentEngine();
    openText(engine, SOURCE);
    engine.toggle(1, true);
    const summary = openText(engine, SOURCE.replace('10, ', ''));
    expect(summary.visibleRows).toBe(6);
  });

  it('returns syntax errors with line and column and no tree', () => {
    const engine = new DocumentEngine();
    const summary = engine.open({ type: 'text', text: '{\n  "a": 1,\n  "b"\n}' }, 'auto');
    expect(summary.ok).toBe(false);
    expect(summary.diagnostics[0]).toMatchObject({
      code: 'syntax.expected-colon',
      line: 4,
      column: 1,
    });
    expect(engine.window(0, 5).rows).toEqual([]);
    expect(engine.serialize(2, false)).toBeNull();
  });

  it('serializes with indentation and sorted keys', () => {
    const engine = new DocumentEngine();
    openText(engine, '{"b": 1, "a": [1, 2]}');
    expect(engine.serialize(0, true)).toBe('{"a":[1,2],"b":1}');
  });

  it('pages through large arrays without building every row', () => {
    const engine = new DocumentEngine();
    const text = `[${Array.from({ length: 100_000 }, (_, i) => i).join(',')}]`;
    const summary = openText(engine, text);
    expect(summary.visibleRows).toBe(100_001);
    const window = engine.window(50_000, 3);
    expect(window.rows.map((r) => r.preview)).toEqual(['49999', '50000', '50001']);
    expect(engine.locateOffset(text.indexOf(',99999') + 1, true)?.row).toBe(100_000);
  });
});

describe('decodeUtf8', () => {
  it('keeps a byte order mark and flags invalid UTF-8', () => {
    const bom = new Uint8Array([0xef, 0xbb, 0xbf, 0x7b, 0x7d]).buffer;
    expect(decodeUtf8(bom)).toEqual({ text: '\ufeff{}', invalidUtf8: false });
    const bad = new Uint8Array([0x22, 0xff, 0x22]).buffer;
    expect(decodeUtf8(bad)).toEqual({ text: '"\ufffd"', invalidUtf8: true });
  });
  it('computes the shape summary on request and drops it when a new document opens', () => {
    const engine = new DocumentEngine();
    openText(engine, '{"rows": [{"x": 1}, {"x": 2, "y": null}]}');
    const shape = engine.shape();
    expect(shape?.collections[0]).toMatchObject({ pattern: "$['rows'][*]", items: 2 });
    expect(engine.shape()).toBe(shape);
    openText(engine, '[1, 2]');
    expect(engine.shape()?.collections[0]).toMatchObject({ pattern: '$[*]', items: 2 });
    engine.open({ type: 'text', text: '{' }, 'auto');
    expect(engine.shape()).toBeNull();
  });
  it('runs JSONPath queries and lists results with locations', () => {
    const engine = new DocumentEngine();
    expect(engine.query('$', 10)).toEqual({ ok: false, reason: 'no-document' });
    openText(engine, SOURCE);
    const outcome = engine.query('$.a[?@ > 15]', 1);
    expect(outcome).toMatchObject({ ok: true, total: 2 });
    if (!outcome.ok) {
      throw new Error('query failed');
    }
    expect(outcome.hits).toHaveLength(1);
    expect(outcome.hits[0]).toMatchObject({
      pointer: '/a/1',
      jsonPath: "$['a'][1]",
      start: SOURCE.indexOf('20'),
      line: 1,
      preview: '20',
    });
    expect(engine.query('$.a[', 10)).toMatchObject({ ok: false, reason: 'invalid', position: 4 });
  });
  it('validates against loaded schemas and locates the issues', () => {
    const engine = new DocumentEngine();
    const base = { main: 0, draft: 'auto' as const, assertFormat: true, maxIssues: 10 };
    const schema = {
      name: 'person.json',
      text: '{"$schema": "http://json-schema.org/draft-07/schema#", "properties": {"age": {"$ref": "defs.json#/definitions/age"}}}',
    };
    const defs = { name: 'defs.json', text: '{"definitions": {"age": {"type": "integer"}}}' };
    expect(engine.validate({ ...base, schemas: [schema, defs] })).toEqual({
      ok: false,
      reason: 'no-document',
    });
    const source = '{"name": "Ann", "age": "x"}';
    openText(engine, source);
    const outcome = engine.validate({ ...base, schemas: [schema, defs] });
    expect(outcome).toMatchObject({ ok: true, valid: false, draft: '7', draftSource: 'declared' });
    if (!outcome.ok) {
      throw new Error('validation failed to run');
    }
    expect(outcome.issues.map((issue) => [issue.pointer, issue.keyword])).toEqual([
      ['/age', 'type'],
    ]);
    expect(outcome.issues[0]).toMatchObject({ line: 1, keyStart: source.indexOf('"age"') });

    expect(
      engine.validate({ ...base, schemas: [{ name: 'bad.json', text: '{"a" 1}' }] }),
    ).toMatchObject({
      ok: false,
      reason: 'schema-syntax',
      file: 'bad.json',
      line: 1,
      column: 6,
    });
    expect(engine.validate({ ...base, schemas: [schema] })).toMatchObject({
      ok: false,
      reason: 'unresolved-ref',
    });
  });

  it('validates JSON Lines record by record', () => {
    const engine = new DocumentEngine();
    engine.open({ type: 'text', text: '{"id": 1}\n{"id": "2"}\n' }, 'jsonl');
    const outcome = engine.validate({
      schemas: [{ name: 's.json', text: '{"properties": {"id": {"type": "integer"}}}' }],
      main: 0,
      draft: '2020-12',
      assertFormat: false,
      maxIssues: 10,
    });
    expect(outcome).toMatchObject({ ok: true, valid: false, records: 2, draftSource: 'chosen' });
    if (outcome.ok) {
      expect(outcome.issues.map((issue) => issue.pointer)).toEqual(['/1/id']);
    }
  });
});

describe('DocumentEngine.diff', () => {
  it('compares the open document with another one and exports a JSON Patch', () => {
    const engine = new DocumentEngine();
    openText(engine, '{"a": [10, 20], "b": 1}');
    const outcome = engine.diff({
      text: '{\n  "a": [10],\n  "c": {"d": 2}\n}',
      hint: 'auto',
      arrayKey: '',
      maxChanges: 10,
    });
    expect(outcome).toMatchObject({ ok: true, total: 3, counts: { added: 1, removed: 2 } });
    if (!outcome.ok) {
      return;
    }
    expect(outcome.changes.map((c) => [c.kind, c.path, c.anchor])).toEqual([
      ['removed', '/b', '/b'],
      ['added', '/c', ''],
      ['removed', '/a/1', '/a/1'],
    ]);
    expect(outcome.changes[1]?.right).toMatchObject({ pointer: '/c', childCount: 1, line: 3 });
    expect(outcome.changes[0]?.left).toMatchObject({ preview: '1', line: 1, column: 17 });
    expect(engine.diffPatch()).toBe(
      '[\n  {"op":"remove","path":"/b"},\n  {"op":"add","path":"/c","value":{"d":2}},\n  {"op":"remove","path":"/a/1"}\n]\n',
    );
    // A new parse drops the comparison.
    openText(engine, '{}');
    expect(engine.diffPatch()).toBeNull();
  });

  it('reports a syntax error in the compared document', () => {
    const engine = new DocumentEngine();
    openText(engine, '{}');
    expect(
      engine.diff({ text: '{\n  "a": }', hint: 'json', arrayKey: '', maxChanges: 10 }),
    ).toMatchObject({ ok: false, reason: 'right-syntax', line: 2, column: 8 });
  });
});

describe('DocumentEngine.table', () => {
  it('pages through an array of objects and exports it as CSV', () => {
    const engine = new DocumentEngine();
    openText(engine, '{"list": [{"a": 1, "b": "x"}, {"a": 2, "c": [1, 2]}, 3]}');
    expect(engine.tableCandidates()).toEqual([{ pointer: '/list', items: 3, objectItems: 2 }]);
    const outcome = engine.table({ pointer: '/list/1/a', offset: 1, limit: 5, maxColumns: 2 });
    expect(outcome).toMatchObject({
      ok: true,
      pointer: '/list',
      items: 3,
      columns: [
        { key: 'a', count: 2 },
        { key: 'b', count: 1 },
      ],
      otherColumns: 1,
      valueColumn: true,
      offset: 1,
    });
    if (!outcome.ok) {
      return;
    }
    expect(outcome.rows.map((row) => [row.index, row.pointer])).toEqual([
      [1, '/list/1'],
      [2, '/list/2'],
    ]);
    expect(outcome.rows[0]?.cells).toEqual([{ kind: 3, text: '2', childCount: 0 }, null]);
    expect(outcome.rows[1]?.value).toEqual({ kind: 3, text: '3', childCount: 0 });
    expect(
      engine.tableCsv({
        pointer: '/list',
        protectFormulas: true,
        byteOrderMark: false,
        valueHeader: '(value)',
      }),
    ).toBe('a,b,c,(value)\r\n1,x,,\r\n2,,"[1,2]",\r\n,,,3\r\n');
    expect(engine.table({ pointer: '', offset: 0, limit: 5, maxColumns: 5 })).toEqual({
      ok: false,
      reason: 'no-array',
    });
  });
});

describe('DocumentEngine.treemap', () => {
  it('returns subtree sizes below a pointer', () => {
    const engine = new DocumentEngine();
    openText(engine, '{"a": {"x": "long text"}, "b": 1}');
    const outcome = engine.treemap({ pointer: '/a', depth: 2, maxChildren: 10, maxNodes: 100 });
    expect(outcome).toMatchObject({ ok: true, root: { pointer: '/a', bytes: 18 } });
    expect(outcome.ok && outcome.root.children.map((child) => child.pointer)).toEqual(['/a/x']);
    // A scalar shows the container it is in.
    const scalar = engine.treemap({ pointer: '/b', depth: 1, maxChildren: 10, maxNodes: 100 });
    expect(scalar.ok && scalar.root.pointer).toBe('');
    expect(engine.treemap({ pointer: '/zz', depth: 1, maxChildren: 1, maxNodes: 1 })).toEqual({
      ok: false,
      reason: 'no-node',
    });
  });
});

describe('DocumentEngine.schemaMap', () => {
  it('reads loaded schema files without an open document', () => {
    const engine = new DocumentEngine();
    const outcome = engine.schemaMap([
      { name: 'a.json', text: '{"$defs": {"x": {"type": "string"}}, "$ref": "#/$defs/x"}' },
    ]);
    expect(outcome).toMatchObject({ ok: true, map: { edges: [{ from: 0, to: 1, count: 1 }] } });
    expect(engine.schemaMap([{ name: 'b.json', text: '{"a": }' }])).toMatchObject({
      ok: false,
      reason: 'schema-syntax',
      file: 'b.json',
      line: 1,
    });
    expect(engine.schemaMap([])).toEqual({ ok: false, reason: 'no-schema' });
  });
});

describe('DocumentEngine XML conversion', () => {
  it('writes the open document as XML and converts XML without replacing it', () => {
    const engine = new DocumentEngine();
    expect(engine.toXml(0)).toEqual({ ok: false, reason: 'no-document' });
    openText(engine, '{"a": [1, "x"]}');
    const outcome = engine.toXml(0);
    expect(outcome).toMatchObject({ ok: true, escaped: 0, records: false });
    const xml = outcome.ok ? outcome.xml : '';
    const back = engine.fromXml({
      input: { type: 'text', text: xml },
      mapping: 'xpath',
      indent: 0,
      dropWhitespace: true,
    });
    expect(back).toMatchObject({ ok: true, json: '{"a":[1,"x"]}\n', encoding: 'utf-8' });
    // The open document is unchanged.
    expect(engine.serialize(0, false)).toBe('{"a":[1,"x"]}');
    expect(
      engine.fromXml({
        input: { type: 'text', text: '<a>\n<b>' },
        mapping: 'jsonml',
        indent: 0,
        dropWhitespace: true,
      }),
    ).toEqual({ ok: false, reason: 'xml', code: 'unexpected-end', line: 2, column: 4, name: null });
  });
});
