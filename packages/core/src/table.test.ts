import { describe, expect, it } from 'vitest';
import { resolvePointer } from './navigate';
import { parseJson } from './parse';
import {
  cellText,
  tableArrayFor,
  tableCandidates,
  tableCsv,
  tableLayout,
  tableRows,
} from './table';

function parsed(source: string) {
  const result = parseJson(source, { format: 'auto' });
  if (!result.ok) {
    throw new Error('parse failed');
  }
  return result.index;
}

const SOURCE =
  '{"rows": [{"id": 1, "name": "Ann", "tags": ["a"]}, {"id": 2, "note": "x, \\"y\\"", "name": null}, 7], "other": [1, 2]}';

describe('table', () => {
  it('lists arrays of objects as candidates, largest first', () => {
    const index = parsed('{"a": [{}, {}], "b": [{}, 1, 2], "c": [{}, {}, {}], "d": [1]}');
    expect(
      tableCandidates(index, '{"a": [{}, {}], "b": [{}, 1, 2], "c": [{}, {}, {}], "d": [1]}'),
    ).toEqual([
      { pointer: '/c', items: 3, objectItems: 3 },
      { pointer: '/a', items: 2, objectItems: 2 },
    ]);
  });

  it('builds columns in order of first appearance and rows of member ids', () => {
    const index = parsed(SOURCE);
    const id = resolvePointer(index, SOURCE, '/rows') ?? -1;
    const layout = tableLayout(index, SOURCE, id);
    expect(layout).toMatchObject({ items: 3, objectItems: 2, valueColumn: true });
    expect(layout.columns).toEqual([
      { key: 'id', count: 2 },
      { key: 'name', count: 2 },
      { key: 'tags', count: 1 },
      { key: 'note', count: 1 },
    ]);
    const rows = tableRows(index, SOURCE, layout, layout.columns, 1, 5);
    expect(rows).toHaveLength(2);
    expect(rows[0]?.cells.map((cell) => (cell < 0 ? null : cellText(index, SOURCE, cell)))).toEqual(
      ['2', 'null', null, 'x, "y"'],
    );
  });

  it('finds the array that contains a node', () => {
    const index = parsed(SOURCE);
    const name = resolvePointer(index, SOURCE, '/rows/0/name') ?? -1;
    expect(tableArrayFor(index, name)).toBe(resolvePointer(index, SOURCE, '/rows'));
    expect(tableArrayFor(index, index.root)).toBe(-1);
  });

  it('writes RFC 4180 CSV with nested values as JSON and protected formulas', () => {
    const source =
      '[{"a": "=SUM(1)", "b": {"x": 1}, "c": -5}, {"a": "line\\nbreak", "c": null, "d": true}, "-x"]';
    const index = parsed(source);
    const layout = tableLayout(index, source, index.root);
    expect(tableCsv(index, source, layout, 'value')).toBe(
      'a,b,c,d,value\r\n\'=SUM(1),"{""x"":1}",-5,,\r\n"line\nbreak",,,true,\r\n,,,,\'-x\r\n',
    );
    expect(
      tableCsv(index, source, layout, 'value', { protectFormulas: false, byteOrderMark: true }),
    ).toMatch(/^\ufeffa,b,c,d,value\r\n=SUM\(1\),/);
  });

  it('keeps the last member of duplicate names and big numbers as written', () => {
    const source = '[{"n": 1, "n": 12345678901234567890}]';
    const index = parsed(source);
    expect(tableCsv(index, source, tableLayout(index, source, index.root), 'value')).toBe(
      'n\r\n12345678901234567890\r\n',
    );
  });
});
