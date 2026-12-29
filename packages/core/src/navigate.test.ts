import { describe, expect, it } from 'vitest';
import {
  childIds,
  indexInParent,
  keyOf,
  nodeAtOffset,
  nodeDepth,
  nodeJsonPath,
  nodePointer,
  resolvePointer,
  scalarPreview,
} from './navigate';
import { parseJson, type JsonIndex } from './parse';

function indexOf(source: string): JsonIndex {
  const result = parseJson(source);
  if (!result.ok) {
    throw new Error('parse failed');
  }
  return result.index;
}

const SOURCE = '{"store": {"book": [{"title": "A"}, {"title": "B"}]}, "a/b": 1, "m~n": 2}';

describe('navigation', () => {
  const index = indexOf(SOURCE);

  it('computes pointers and normalized paths for every node', () => {
    const pointers = Array.from({ length: index.count }, (_, id) => nodePointer(index, SOURCE, id));
    expect(pointers).toEqual([
      '',
      '/store',
      '/store/book',
      '/store/book/0',
      '/store/book/0/title',
      '/store/book/1',
      '/store/book/1/title',
      '/a~1b',
      '/m~0n',
    ]);
    expect(nodeJsonPath(index, SOURCE, 6)).toBe("$['store']['book'][1]['title']");
  });

  it('resolves pointers back to ids', () => {
    for (let id = 0; id < index.count; id += 1) {
      expect(resolvePointer(index, SOURCE, nodePointer(index, SOURCE, id))).toBe(id);
    }
    expect(resolvePointer(index, SOURCE, '/store/book/2')).toBeNull();
    expect(resolvePointer(index, SOURCE, '/store/book/01')).toBeNull();
    expect(resolvePointer(index, SOURCE, '/store/book/-')).toBeNull();
    expect(resolvePointer(index, SOURCE, '/missing')).toBeNull();
    expect(resolvePointer(index, SOURCE, 'bad')).toBeNull();
  });

  it('resolves a duplicated key to the last member', () => {
    const source = '{"k": 1, "k": 2}';
    const dup = indexOf(source);
    expect(resolvePointer(dup, source, '/k')).toBe(2);
  });

  it('finds the deepest node at an offset, keys included', () => {
    expect(nodeAtOffset(index, SOURCE.indexOf('"title": "B"'))).toBe(6);
    expect(nodeAtOffset(index, SOURCE.indexOf('"B"') + 3)).toBe(6);
    expect(nodeAtOffset(index, SOURCE.indexOf('"a/b"'))).toBe(7);
    expect(nodeAtOffset(index, 0)).toBe(0);
    expect(nodeAtOffset(index, SOURCE.indexOf(', "a/b"') + 1)).toBe(0);
  });

  it('reports keys, positions, depth, and child slices', () => {
    expect(keyOf(index, SOURCE, 7)).toBe('a/b');
    expect(keyOf(index, SOURCE, 3)).toBeNull();
    expect(indexInParent(index, 5)).toBe(1);
    expect(indexInParent(index, 0)).toBe(-1);
    expect(nodeDepth(index, 4)).toBe(4);
    expect(childIds(index, 0)).toEqual([1, 7, 8]);
    expect(childIds(index, 0, 1, 1)).toEqual([7]);
    expect(childIds(index, 4)).toEqual([]);
  });

  it('shortens long scalar previews', () => {
    const source = `["${'x'.repeat(200)}"]`;
    const long = indexOf(source);
    const preview = scalarPreview(long, source, 1, 10);
    expect(preview).toHaveLength(10);
    expect(preview.endsWith('…')).toBe(true);
  });

  it('addresses JSON Lines records as items of a virtual array', () => {
    const source = '{"a": 1}\n{"a": 2}\n';
    const result = parseJson(source);
    if (!result.ok) {
      throw new Error('parse failed');
    }
    const lines = result.index;
    expect(nodePointer(lines, source, 2)).toBe('/1');
    expect(nodePointer(lines, source, 3)).toBe('/1/a');
    expect(nodePointer(lines, source, lines.root)).toBe('');
    expect(resolvePointer(lines, source, '/1/a')).toBe(3);
    expect(nodeAtOffset(lines, source.indexOf('2'))).toBe(3);
  });
});
