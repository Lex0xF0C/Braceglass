import { describe, expect, it } from 'vitest';
import { escapePointerToken, formatPointer, parsePointer, unescapePointerToken } from './pointer';

describe('JSON Pointer (RFC 6901)', () => {
  it('escapes and unescapes tokens in the order the RFC requires', () => {
    expect(escapePointerToken('a/b~c')).toBe('a~1b~0c');
    expect(unescapePointerToken('a~1b~0c')).toBe('a/b~c');
    // "~01" must decode to "~1", not "/".
    expect(unescapePointerToken('~01')).toBe('~1');
  });

  it('rejects invalid escapes', () => {
    expect(unescapePointerToken('~2')).toBeNull();
    expect(unescapePointerToken('a~')).toBeNull();
    expect(parsePointer('/a~2')).toEqual({ ok: false, reason: 'invalid-escape' });
  });

  it('parses the examples from RFC 6901 §5', () => {
    expect(parsePointer('')).toEqual({ ok: true, tokens: [] });
    expect(parsePointer('/foo/0')).toEqual({ ok: true, tokens: ['foo', '0'] });
    expect(parsePointer('/')).toEqual({ ok: true, tokens: [''] });
    expect(parsePointer('/a~1b')).toEqual({ ok: true, tokens: ['a/b'] });
    expect(parsePointer('/m~0n')).toEqual({ ok: true, tokens: ['m~n'] });
    expect(parsePointer('foo')).toEqual({ ok: false, reason: 'missing-leading-slash' });
  });

  it('formats tokens and round-trips through parsePointer', () => {
    const tokens = ['', 'a/b', 'm~n', '日本語', 'k"l'];
    const pointer = formatPointer(tokens);
    expect(pointer).toBe('//a~1b/m~0n/日本語/k"l');
    expect(parsePointer(pointer)).toEqual({ ok: true, tokens });
    expect(formatPointer(['items', 3])).toBe('/items/3');
  });
});
