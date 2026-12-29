import { describe, expect, it } from 'vitest';
import { parseJson } from './parse';
import { sizeTree, utf8Length } from './sizes';

function parsed(source: string) {
  const result = parseJson(source, { format: 'auto' });
  if (!result.ok) {
    throw new Error('parse failed');
  }
  return result.index;
}

describe('utf8Length', () => {
  it('counts UTF-8 bytes, including surrogate pairs and lone surrogates', () => {
    expect(utf8Length('aé日😀', 0, 5)).toBe(1 + 2 + 3 + 4);
    expect(utf8Length('\ud800x', 0, 2)).toBe(4);
  });
});

describe('sizeTree', () => {
  it('lists children largest first with UTF-8 sizes and pointers', () => {
    const source = '{"small": 1, "big": {"日本": "語語語", "x/y": [1, 2]}, "list": [10, 200]}';
    const tree = sizeTree(parsed(source), source, 0, { depth: 2 });
    expect(tree).toMatchObject({ pointer: '', bytes: 78 });
    expect(tree.children.map((child) => [child.key, child.pointer])).toEqual([
      ['big', '/big'],
      ['list', '/list'],
      ['small', '/small'],
    ]);
    const big = tree.children[0];
    expect(big?.children.map((child) => [child.key, child.pointer, child.bytes])).toEqual([
      ['日本', '/big/日本', 11],
      ['x/y', '/big/x~1y', 6],
    ]);
    expect(tree.children[1]?.children.map((child) => [child.index, child.pointer])).toEqual([
      [1, '/list/1'],
      [0, '/list/0'],
    ]);
  });

  it('groups the children above the limits', () => {
    const source = '[1, 22, 333, 4444]';
    const tree = sizeTree(parsed(source), source, 0, { maxChildren: 2 });
    expect(tree.children.map((child) => child.bytes)).toEqual([4, 3]);
    expect(tree.others).toEqual({ count: 2, bytes: 3 });
    const capped = sizeTree(parsed(source), source, 0, { maxNodes: 2 });
    expect(capped.children).toHaveLength(1);
    expect(capped.others?.count).toBe(3);
  });

  it('stops at the depth limit', () => {
    const source = '{"a": {"b": {"c": 1}}}';
    const tree = sizeTree(parsed(source), source, 0, { depth: 1 });
    expect(tree.children[0]?.children).toEqual([]);
    expect(tree.children[0]?.childCount).toBe(1);
  });
});
