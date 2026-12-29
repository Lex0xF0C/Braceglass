import { describe, expect, it } from 'vitest';
import { canonicalNumber, diffJson, formatJsonPatch, type DiffOptions } from './diff';
import { parseJson } from './parse';
import { parsePointer } from './pointer';
import { toJsValue, type JsonValue } from './value';

function parsed(source: string) {
  const result = parseJson(source, { format: 'auto' });
  if (!result.ok) {
    throw new Error('parse failed');
  }
  return result.index;
}

function diff(a: string, b: string, options: DiffOptions = {}) {
  const left = parsed(a);
  const right = parsed(b);
  const result = diffJson(left, a, right, b, options);
  if (!result.ok) {
    throw new Error('budget');
  }
  return { ...result, patch: formatJsonPatch(result.changes, right, b) };
}

/** Minimal RFC 6902 apply (add, remove, replace, move) for checking generated patches. */
function applyPatch(document: JsonValue, patch: string): JsonValue {
  const ops = JSON.parse(patch) as { op: string; path: string; from?: string; value?: JsonValue }[];
  let root = JSON.parse(JSON.stringify(document)) as JsonValue;
  const locate = (pointer: string) => {
    const parsedPointer = parsePointer(pointer);
    if (!parsedPointer.ok) {
      throw new Error(`bad pointer ${pointer}`);
    }
    const tokens = [...parsedPointer.tokens];
    const last = tokens.pop();
    let parent: JsonValue = root;
    for (const token of tokens) {
      parent = Array.isArray(parent)
        ? (parent[Number(token)] as JsonValue)
        : ((parent as Record<string, JsonValue>)[token] as JsonValue);
    }
    return { parent, last };
  };
  const take = (pointer: string): JsonValue => {
    const { parent, last } = locate(pointer);
    if (Array.isArray(parent)) {
      return parent.splice(Number(last), 1)[0] as JsonValue;
    }
    const record = parent as Record<string, JsonValue>;
    const value = record[last ?? ''] as JsonValue;
    Reflect.deleteProperty(record, last ?? '');
    return value;
  };
  const put = (pointer: string, value: JsonValue, insert: boolean) => {
    if (pointer === '') {
      root = value;
      return;
    }
    const { parent, last } = locate(pointer);
    if (Array.isArray(parent)) {
      const position = last === '-' ? parent.length : Number(last);
      if (insert) {
        parent.splice(position, 0, value);
      } else {
        parent[position] = value;
      }
    } else {
      (parent as Record<string, JsonValue>)[last ?? ''] = value;
    }
  };
  for (const op of ops) {
    if (op.op === 'remove') {
      take(op.path);
    } else if (op.op === 'add') {
      put(op.path, op.value as JsonValue, true);
    } else if (op.op === 'replace') {
      put(op.path, op.value as JsonValue, false);
    } else if (op.op === 'move') {
      put(op.path, take(op.from ?? ''), true);
    }
  }
  return root;
}

function roundTrip(a: string, b: string, options: DiffOptions = {}) {
  const result = diff(a, b, options);
  const applied = applyPatch(toJsValue(parsed(a), a), result.patch);
  expect(applied).toEqual(toJsValue(parsed(b), b));
  return result;
}

describe('canonicalNumber', () => {
  it('compares exact decimal values', () => {
    expect(canonicalNumber('1')).toBe(canonicalNumber('1.0'));
    expect(canonicalNumber('1e2')).toBe(canonicalNumber('100'));
    expect(canonicalNumber('0.5')).toBe(canonicalNumber('5E-1'));
    expect(canonicalNumber('-0')).toBe(canonicalNumber('0.000'));
    expect(canonicalNumber('12345678901234567890')).not.toBe(
      canonicalNumber('12345678901234567891'),
    );
  });
});

describe('diffJson', () => {
  it('finds no change between equal documents written differently', () => {
    const result = diff(
      '{"a": 1.0, "b": "\\u0041", "c": [true, null]}',
      '{"c":[true,null],"b":"A","a":1}',
    );
    expect(result.changes).toHaveLength(0);
    expect(result.patch).toBe('[]\n');
  });

  it('lists added, removed, and changed members with pointers on both sides', () => {
    const result = roundTrip('{"a": 1, "b": {"x/y": 2}, "c": 3}', '{"a": 2, "b": {}, "d": [1]}');
    expect(result.counts).toEqual({ added: 1, removed: 2, changed: 1, moved: 0 });
    expect(
      result.changes.map((c) => [c.kind, c.op, c.path, c.leftPointer, c.rightPointer]),
    ).toEqual([
      ['removed', 'remove', '/c', '/c', null],
      ['added', 'add', '/d', null, '/d'],
      ['changed', 'replace', '/a', '/a', '/a'],
      ['removed', 'remove', '/b/x~1y', '/b/x~1y', null],
    ]);
  });

  it('keeps large integers exact and copies values from the source', () => {
    const result = roundTrip('[12345678901234567890]', '[12345678901234567891]');
    expect(result.counts.changed).toBe(1);
    expect(result.patch).toContain('"value":12345678901234567891');
  });

  it('replaces a value whose type changed', () => {
    const result = roundTrip('{"a": {"b": 1}}', '{"a": [1]}');
    expect(result.changes.map((c) => [c.op, c.path])).toEqual([['replace', '/a']]);
  });

  it('replaces the whole document when the roots differ in type', () => {
    const result = roundTrip('[1]', '{"a": 1}');
    expect(result.changes.map((c) => [c.op, c.path])).toEqual([['replace', '']]);
  });

  it('matches array items by position by default', () => {
    const result = roundTrip('[1, 2, 3, 4]', '[1, 5]');
    expect(result.changes.map((c) => [c.op, c.path])).toEqual([
      ['remove', '/3'],
      ['remove', '/2'],
      ['replace', '/1'],
    ]);
  });

  it('matches array items by a key member, with moves, additions, and removals', () => {
    const a = '[{"id": 1, "v": "a"}, {"id": 2, "v": "b"}, {"id": 3, "v": "c"}, {"id": 4}]';
    const b = '[{"id": 3, "v": "c"}, {"id": 5}, {"id": 1, "v": "A"}, {"id": 2, "v": "b"}]';
    const result = roundTrip(a, b, { arrayKey: 'id' });
    expect(result.keyedArrays).toBe(1);
    expect(result.counts).toEqual({ added: 1, removed: 1, changed: 1, moved: 1 });
    const moved = result.changes.find((c) => c.kind === 'moved');
    expect(moved).toMatchObject({ leftPointer: '/2', rightPointer: '/0', from: '/2', path: '/0' });
    const changed = result.changes.find((c) => c.kind === 'changed');
    expect(changed).toMatchObject({ leftPointer: '/0/v', rightPointer: '/2/v' });
  });

  it('falls back to positions when the key is missing or repeated', () => {
    const result = roundTrip('[{"id": 1}, {"id": 1}]', '[{"id": 1}]', { arrayKey: 'id' });
    expect(result.keyedArrays).toBe(0);
    expect(result.positionalFallbacks).toBe(1);
    expect(result.changes.map((c) => [c.op, c.path])).toEqual([['remove', '/1']]);
  });

  it('round-trips reordered and nested keyed arrays', () => {
    const a = JSON.stringify({
      users: Array.from({ length: 30 }, (_, k) => ({ id: `u${k}`, tags: [k, k + 1], n: k })),
    });
    const users = Array.from({ length: 30 }, (_, k) => ({ id: `u${29 - k}`, tags: [k], n: 1 }));
    users.splice(4, 2);
    users.push({ id: 'new', tags: [], n: 0 });
    roundTrip(a, JSON.stringify({ users }), { arrayKey: 'id' });
    roundTrip(a, JSON.stringify({ users }));
  });

  it('round-trips random documents', () => {
    let seed = 42;
    const random = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    };
    const value = (depth: number): JsonValue => {
      const r = random();
      if (depth > 3 || r < 0.3) {
        return [1, 'a', true, null, 2.5, 'b'][Math.floor(random() * 6)] as JsonValue;
      }
      if (r < 0.6) {
        return Array.from({ length: Math.floor(random() * 5) }, (_, k) =>
          random() < 0.5
            ? { id: k + Math.floor(random() * 3), v: value(depth + 1) }
            : value(depth + 1),
        );
      }
      const object: Record<string, JsonValue> = {};
      for (let k = Math.floor(random() * 4); k > 0; k -= 1) {
        object[['x', 'y', 'z', 'id'][Math.floor(random() * 4)] as string] = value(depth + 1);
      }
      return object;
    };
    for (let run = 0; run < 300; run += 1) {
      const a = JSON.stringify(value(0));
      const b = JSON.stringify(value(0));
      roundTrip(a, b);
      roundTrip(a, b, { arrayKey: 'id' });
    }
  });

  it('uses the last member of duplicate names', () => {
    const result = diff('{"a": 1, "a": 2}', '{"a": 2}');
    expect(result.changes).toHaveLength(0);
  });

  it('compares JSON Lines records as array items', () => {
    const result = diff('{"a":1}\n{"a":2}\n', '{"a":1}\n{"a":3}\n');
    expect(result.changes.map((c) => c.path)).toEqual(['/1/a']);
  });

  it('stops at the change budget', () => {
    const left = parsed('[1, 2, 3]');
    const right = parsed('[4, 5, 6]');
    expect(diffJson(left, '[1, 2, 3]', right, '[4, 5, 6]', { maxChanges: 2 })).toEqual({
      ok: false,
      reason: 'budget',
    });
  });

  it('handles deep nesting without recursion', () => {
    const depth = 5000;
    const a = `${'['.repeat(depth)}1${']'.repeat(depth)}`;
    const b = `${'['.repeat(depth)}2${']'.repeat(depth)}`;
    const result = diff(a, b);
    expect(result.changes).toHaveLength(1);
    expect(result.changes[0]?.path === '/0'.repeat(depth)).toBe(true);
  });
});
