import { describe, expect, it } from 'vitest';
import { formatNormalizedPath } from './jsonpath';
import { computeLineStarts, offsetToLineColumn } from './lines';

describe('formatNormalizedPath (RFC 9535 §2.7)', () => {
  it('formats names and indices', () => {
    expect(formatNormalizedPath([])).toBe('$');
    expect(
      formatNormalizedPath([
        { type: 'name', name: 'a' },
        { type: 'index', index: 0 },
      ]),
    ).toBe("$['a'][0]");
  });

  it('escapes quotes, backslashes, and control characters', () => {
    expect(formatNormalizedPath([{ type: 'name', name: "it's\\\n\t\u0001" }])).toBe(
      "$['it\\'s\\\\\\n\\t\\u0001']",
    );
    expect(formatNormalizedPath([{ type: 'name', name: '日本"' }])).toBe(`$['日本"']`);
  });
});

describe('line lookup', () => {
  it('maps offsets to 1-based lines and columns', () => {
    const starts = computeLineStarts('ab\ncd\r\n\nx');
    expect(Array.from(starts)).toEqual([0, 3, 7, 8]);
    expect(offsetToLineColumn(starts, 0)).toEqual({ line: 1, column: 1 });
    expect(offsetToLineColumn(starts, 4)).toEqual({ line: 2, column: 2 });
    expect(offsetToLineColumn(starts, 8)).toEqual({ line: 4, column: 1 });
  });
});
