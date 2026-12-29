import { describe, expect, it } from 'vitest';
import { parseJson, type FormatHint } from './parse';
import { computeShape, type ShapeOptions } from './shape';

function shapeOf(source: string, format: FormatHint = 'auto', options: ShapeOptions = {}) {
  const result = parseJson(source, { format });
  if (!result.ok) {
    throw new Error('parse failed');
  }
  return computeShape(result.index, source, options);
}

describe('computeShape', () => {
  it('summarizes key presence and type mixes across the items of an array', () => {
    const shape = shapeOf(
      '{"users": [{"id": 1, "name": "Ann", "tags": ["a"]}, {"id": 2, "name": null}, {"id": "3"}]}',
    );
    const users = shape.collections.find((c) => c.pattern === "$['users'][*]");
    expect(users).toMatchObject({
      examplePointer: '/users/0',
      items: 3,
      kinds: { object: 3, array: 0, string: 0, number: 0, boolean: 0, null: 0 },
      otherKeys: 0,
    });
    expect(users?.keys.map((k) => [k.key, k.count])).toEqual([
      ['id', 3],
      ['name', 2],
      ['tags', 1],
    ]);
    expect(users?.keys[0]?.kinds).toMatchObject({ number: 2, string: 1 });
    expect(users?.keys[1]?.kinds).toMatchObject({ string: 1, null: 1 });
  });

  it('merges nested arrays by pattern and orders collections by size', () => {
    const shape = shapeOf('{"m": [[1, 2], [3, true]], "n": [{}]}');
    expect(shape.collections.map((c) => [c.pattern, c.items])).toEqual([
      ["$['m'][*][*]", 4],
      ["$['m'][*]", 2],
      ["$['n'][*]", 1],
    ]);
    expect(shape.collections[0]?.kinds).toMatchObject({ number: 3, boolean: 1 });
  });

  it('treats JSON Lines records as one collection', () => {
    const shape = shapeOf('{"a": 1}\n{"a": 2, "b": true}\n', 'jsonl');
    expect(shape.collections[0]).toMatchObject({ pattern: '$[*]', items: 2, examplePointer: '/0' });
    expect(shape.collections[0]?.keys.map((k) => [k.key, k.count])).toEqual([
      ['a', 2],
      ['b', 1],
    ]);
  });

  it('escapes member names in patterns', () => {
    const shape = shapeOf('{"it\'s": [1]}');
    expect(shape.collections[0]?.pattern).toBe("$['it\\'s'][*]");
  });

  it('limits collections, keys, and patterns', () => {
    const shape = shapeOf('{"a": [{"x": 1, "y": 2, "z": 3}], "b": [1], "c": [2]}', 'auto', {
      maxCollections: 2,
      maxKeys: 1,
    });
    expect(shape.collections).toHaveLength(2);
    expect(shape.otherCollections).toBe(1);
    expect(shape.collections[0]?.keys).toHaveLength(1);
    expect(shape.collections[0]?.otherKeys).toBe(2);
    expect(shapeOf('{"a": [{"x": [1]}]}', 'auto', { maxPatterns: 3 }).truncated).toBe(true);
  });

  it('returns no collections for a document without arrays', () => {
    expect(shapeOf('{"a": {"b": 1}}')).toEqual({
      collections: [],
      otherCollections: 0,
      truncated: false,
    });
  });
});
