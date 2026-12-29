import { describe, expect, it } from 'vitest';
import { parseJson } from './parse';
import { serializeJson } from './serialize';

function write(source: string, indent: number, sortKeys = false) {
  const result = parseJson(source);
  if (!result.ok) {
    throw new Error('parse failed');
  }
  return serializeJson(result.index, source, { indent, sortKeys });
}

describe('serializeJson', () => {
  const source =
    '{ "b" : [1, {"x":true}, [] ], "a":{}, "n": 12345678901234567890, "s": "\\u00e9" }';

  it('formats with indentation like JSON.stringify for plain documents', () => {
    const plain = '{"b": [1, {"x": true}, []], "a": {}, "c": "d"}';
    expect(write(plain, 2)).toBe(JSON.stringify(JSON.parse(plain), null, 2));
    expect(write(plain, 0)).toBe(JSON.stringify(JSON.parse(plain)));
  });

  it('keeps raw lexemes (big integers, escapes) when minifying', () => {
    expect(write(source, 0)).toBe(
      '{"b":[1,{"x":true},[]],"a":{},"n":12345678901234567890,"s":"\\u00e9"}',
    );
  });

  it('sorts keys stably and keeps duplicates', () => {
    expect(write('{"b": 1, "a": {"d": 1, "c": 2}, "b": 2}', 0, true)).toBe(
      '{"a":{"c":2,"d":1},"b":1,"b":2}',
    );
  });

  it('drops comments and trailing commas', () => {
    expect(write('// c\n{"a": [1,], /* x */ "b": 2,}', 0)).toBe('{"a":[1],"b":2}');
  });

  it('writes JSON Lines records one per line', () => {
    expect(write('{ "a" : 1 }\n[ 2 ]', 2)).toBe('{"a":1}\n[2]\n');
  });

  it('writes scalar roots as is', () => {
    expect(write('  "x"  ', 2)).toBe('"x"');
  });
});
