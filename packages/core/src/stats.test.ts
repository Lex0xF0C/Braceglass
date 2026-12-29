import { describe, expect, it } from 'vitest';
import { parseJson } from './parse';
import { computeStats } from './stats';

function statsOf(source: string, options = {}) {
  const result = parseJson(source);
  if (!result.ok) {
    throw new Error('parse failed');
  }
  return computeStats(result.index, source, options);
}

describe('computeStats', () => {
  it('counts types, depth, keys, and container sizes', () => {
    const stats = statsOf(
      '{"users": [{"id": 1, "name": "Ann", "tags": []}, {"id": 2, "name": null, "ok": true}], "n": 3.5}',
    );
    expect(stats).toMatchObject({
      nodes: 11,
      objects: 3,
      arrays: 2,
      strings: 1,
      numbers: 3,
      booleans: 1,
      nulls: 1,
      maxDepth: 3,
      members: 8,
      distinctKeys: 6,
      maxObjectMembers: 3,
      maxArrayLength: 2,
      emptyContainers: 1,
      longestString: 3,
    });
    expect(stats.topKeys.slice(0, 2)).toEqual([
      { key: 'id', count: 2 },
      { key: 'name', count: 2 },
    ]);
    expect(stats.largestSubtrees[0]).toMatchObject({ pointer: '/users', kind: 'array', nodes: 9 });
  });

  it('limits the top lists', () => {
    const stats = statsOf('{"a": {}, "b": [], "c": {"d": []}}', { topKeys: 2, topSubtrees: 1 });
    expect(stats.topKeys).toHaveLength(2);
    expect(stats.largestSubtrees).toHaveLength(1);
    expect(stats.largestSubtrees[0]?.pointer).toBe('/c');
  });

  it('treats JSON Lines records as top-level values', () => {
    const stats = statsOf('{"a": 1}\n{"a": [2]}\n');
    expect(stats).toMatchObject({ nodes: 5, objects: 2, arrays: 1, maxDepth: 2, members: 2 });
    expect(stats.largestSubtrees.map((s) => s.pointer)).toEqual(['/1', '/0', '/1/a']);
  });
});
