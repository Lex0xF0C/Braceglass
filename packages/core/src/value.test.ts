import { describe, expect, it } from 'vitest';
import { parseJson } from './parse';
import { toJsValue } from './value';

function valueOf(source: string, format: 'auto' | 'jsonl' = 'auto') {
  const result = parseJson(source, { format });
  if (!result.ok) {
    throw new Error('parse failed');
  }
  return toJsValue(result.index, source);
}

describe('toJsValue', () => {
  it('converts nested values like JSON.parse', () => {
    const source = '{"a": [1, -2.5e3, "x\\u00e9", true, false, null], "b": {"c": {}}}';
    expect(valueOf(source)).toEqual(JSON.parse(source));
  });

  it('keeps the last value of a duplicated name and "__proto__" as an own member', () => {
    const value = valueOf('{"a": 1, "a": 2, "__proto__": {"x": 1}}') as Record<string, unknown>;
    expect(value.a).toBe(2);
    expect(Object.keys(value)).toEqual(['a', '__proto__']);
    expect(Object.getPrototypeOf(value)).toBe(Object.prototype);
  });

  it('returns JSON Lines records as an array', () => {
    expect(valueOf('{"a": 1}\n[2]\n', 'jsonl')).toEqual([{ a: 1 }, [2]]);
  });

  it('handles deep nesting without recursion', () => {
    const depth = 5000;
    const value = valueOf(`${'['.repeat(depth)}${']'.repeat(depth)}`);
    let current: unknown = value;
    let levels = 0;
    while (Array.isArray(current) && current.length > 0) {
      current = current[0];
      levels += 1;
    }
    expect(levels).toBe(depth - 1);
  });
});
