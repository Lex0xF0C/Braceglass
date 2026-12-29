import { describe, expect, it } from 'vitest';
import { analyzeJson } from './analyze';
import { DIAGNOSTIC_SEVERITY, type DiagnosticCode } from './diagnostics';
import { NO_KEY, NodeKind, decodeStringContent, parseJson, type ParseResult } from './parse';

function codes(result: ParseResult): DiagnosticCode[] {
  return result.diagnostics.map((d) => d.code);
}

function ok(source: string, format?: 'auto' | 'json' | 'jsonc' | 'jsonl') {
  const result = parseJson(source, format ? { format } : {});
  if (!result.ok) {
    throw new Error(`expected ok, got ${JSON.stringify(result.diagnostics)}`);
  }
  return result;
}

describe('parseJson: structure and offsets', () => {
  it('indexes nested values in document order with offsets and keys', () => {
    const source = '{"a": [1, true, null], "b": {"c": "x"}}';
    const { index, format } = ok(source);
    expect(format).toBe('json');
    expect(index.count).toBe(7);
    expect(index.root).toBe(0);
    expect(Array.from(index.kind)).toEqual([
      NodeKind.Object,
      NodeKind.Array,
      NodeKind.Number,
      NodeKind.True,
      NodeKind.Null,
      NodeKind.Object,
      NodeKind.String,
    ]);
    // Root spans the whole text.
    expect([index.start[0], index.end[0]]).toEqual([0, source.length]);
    // "a" member: key offsets and value offsets.
    expect(source.slice(index.keyStart[1], index.keyEnd[1])).toBe('"a"');
    expect(source.slice(index.start[1], index.end[1])).toBe('[1, true, null]');
    expect(index.keyStart[2]).toBe(NO_KEY);
    expect(
      Array.from(
        index.children.subarray(
          index.childStart[1] ?? 0,
          (index.childStart[1] ?? 0) + (index.childCount[1] ?? 0),
        ),
      ),
    ).toEqual([2, 3, 4]);
    expect(index.parent[6]).toBe(5);
    expect(index.synthetic).toBe(false);
  });

  it('keeps raw number lexemes and integers beyond 2^53 untouched', () => {
    const source = '[12345678901234567890, -0, 1.5e+300]';
    const result = ok(source);
    const { index } = result;
    expect(source.slice(index.start[1], index.end[1])).toBe('12345678901234567890');
    expect(source.slice(index.start[2], index.end[2])).toBe('-0');
    expect(codes(result)).toEqual(['strict.unsafe-integer']);
  });

  it('accepts every scalar as a top-level value with an info note', () => {
    for (const source of ['1', '"s"', 'true', 'false', 'null']) {
      const result = ok(source);
      expect(codes(result)).toEqual(['strict.scalar-root']);
      expect(result.diagnostics[0]?.severity).toBe('info');
    }
  });

  it('handles deep nesting without recursion', () => {
    const depth = 5000;
    const source = '['.repeat(depth) + ']'.repeat(depth);
    const { index } = ok(source);
    expect(index.count).toBe(depth);
  });

  it('rejects nesting beyond maxDepth', () => {
    const result = parseJson('[[[[]]]]', { maxDepth: 3 });
    expect(result.ok).toBe(false);
    expect(codes(result)).toEqual(['limit.depth']);
    expect(result.diagnostics[0]?.params).toEqual({ limit: 3 });
  });
});

describe('parseJson: syntax errors', () => {
  const cases: [string, DiagnosticCode, number][] = [
    ['', 'syntax.empty', 0],
    ['   ', 'syntax.empty', 3],
    ['{"a" 1}', 'syntax.expected-colon', 5],
    ['{"a": 1 "b": 2}', 'syntax.expected-comma-or-close', 8],
    ['{1: 2}', 'syntax.expected-key', 1],
    ['[1, 2', 'syntax.unexpected-end', 5],
    ['"abc', 'syntax.unterminated-string', 0],
    ['"a\\x"', 'syntax.invalid-escape', 2],
    ['"a\\u12G4"', 'syntax.invalid-escape', 2],
    ['"a\tb"', 'syntax.control-character', 2],
    ['01', 'syntax.invalid-number', 0],
    ['1.', 'syntax.invalid-number', 0],
    ['-', 'syntax.invalid-number', 0],
    ['1e+', 'syntax.invalid-number', 0],
    ['[nul]', 'syntax.unexpected-token', 1],
    ["{'a': 1}", 'syntax.expected-key', 1],
    ['[1] 2', 'syntax.trailing-content', 4],
    ['/* open', 'syntax.unterminated-comment', 0],
  ];
  for (const [source, code, start] of cases) {
    it(`${JSON.stringify(source)} -> ${code}`, () => {
      const result = parseJson(source);
      expect(result.ok).toBe(false);
      const error = result.diagnostics.find((d) => d.severity === 'error');
      expect(error?.code).toBe(code);
      expect(error?.range.start).toBe(start);
      expect(error?.messageKey).toBe(`diagnostic.${code}`);
    });
  }

  it('names the unclosed bracket at the end of input', () => {
    const result = parseJson('{"a": [1');
    expect(result.diagnostics[0]?.params).toEqual({ bracket: '[', offset: 6 });
  });

  it('every code has a severity', () => {
    for (const result of cases.map(([source]) => parseJson(source))) {
      for (const diagnostic of result.diagnostics) {
        expect(DIAGNOSTIC_SEVERITY[diagnostic.code]).toBe(diagnostic.severity);
      }
    }
  });
});

describe('parseJson: interoperability warnings (RFC 7493)', () => {
  it('reports duplicate keys with the decoded key name', () => {
    const result = ok('{"a": 1, "\\u0061": 2, "b": {"a": 3}}');
    expect(codes(result)).toEqual(['strict.duplicate-key']);
    expect(result.diagnostics[0]?.params).toEqual({ key: 'a' });
    expect(result.diagnostics[0]?.range).toEqual({ start: 9, end: 17 });
  });

  it('reports integers beyond the safe range at exactly 2^53', () => {
    expect(codes(ok('[9007199254740991, -9007199254740991]'))).toEqual([]);
    expect(codes(ok('[9007199254740992]'))).toEqual(['strict.unsafe-integer']);
    expect(codes(ok('[-90071992547409920]'))).toEqual(['strict.unsafe-integer']);
  });

  it('reports overflow, underflow, and excess precision', () => {
    expect(codes(ok('[1e400]'))).toEqual(['strict.number-overflow']);
    expect(codes(ok('[1e-400]'))).toEqual(['strict.number-underflow']);
    expect(codes(ok('[0.0, 0e5]'))).toEqual([]);
    expect(codes(ok('[3.141592653589793238]'))).toEqual(['strict.precision-loss']);
    expect(codes(ok('[3.14159265358979300000]'))).toEqual([]);
  });

  it('reports lone surrogates in escapes and in raw text, but accepts pairs', () => {
    expect(codes(ok('["\\ud83d\\ude00", "😀"]'))).toEqual([]);
    expect(codes(ok('["\\ud83d"]'))).toEqual(['strict.lone-surrogate']);
    expect(codes(ok('["\\ude00x"]'))).toEqual(['strict.lone-surrogate']);
    expect(codes(ok('["\ud83dx"]'))).toEqual(['strict.lone-surrogate']);
  });

  it('reports noncharacters', () => {
    expect(codes(ok('["\\ufdd0", "\\uffff", "\\ud83f\\udffe"]'))).toEqual([
      'strict.noncharacter',
      'strict.noncharacter',
      'strict.noncharacter',
    ]);
  });

  it('reports a byte order mark and skips it', () => {
    const result = ok('\ufeff{"a": 1}');
    expect(result.hasBom).toBe(true);
    expect(codes(result)).toEqual(['strict.bom']);
    expect(result.index.start[0]).toBe(1);
  });

  it('caps diagnostics per code but counts them all', () => {
    const source = `{${Array.from({ length: 10 }, () => '"k": 1').join(', ')}}`;
    const result = parseJson(source, { maxDiagnosticsPerCode: 3 });
    expect(codes(result)).toHaveLength(3);
    expect(result.diagnosticCounts['strict.duplicate-key']).toBe(9);
  });
});

describe('parseJson: JSONC and JSON Lines', () => {
  it('accepts comments and trailing commas as JSONC with warnings', () => {
    const source = '// head\n{\n  "a": 1, /* note */\n  "b": [1, 2,],\n}\n';
    const result = ok(source);
    expect(result.format).toBe('jsonc');
    expect(codes(result)).toEqual([
      'strict.comment',
      'strict.comment',
      'strict.trailing-comma',
      'strict.trailing-comma',
    ]);
    const commas = result.diagnostics.filter((d) => d.code === 'strict.trailing-comma');
    expect(commas.map((d) => source.slice(d.range.start, d.range.end))).toEqual([',', ',']);
  });

  it('labels a JSONC hint even without comments', () => {
    expect(ok('{}', 'jsonc').format).toBe('jsonc');
  });

  it('detects JSON Lines and wraps records in a synthetic array', () => {
    const source = '{"a": 1}\n{"a": 2}\n\n[3]\n';
    const result = ok(source);
    expect(result.format).toBe('jsonl');
    const { index } = result;
    expect(index.synthetic).toBe(true);
    expect(index.kind[index.root]).toBe(NodeKind.Array);
    expect(index.childCount[index.root]).toBe(3);
    expect(index.parent[0]).toBe(index.root);
    expect(codes(result)).toEqual([]);
  });

  it('treats a single value with a JSONL hint as one record', () => {
    const result = ok('{"a": 1}\n', 'jsonl');
    expect(result.format).toBe('jsonl');
    expect(result.index.childCount[result.index.root]).toBe(1);
  });

  it('rejects several values when the hint is JSON or on one line', () => {
    expect(parseJson('1\n2', { format: 'json' }).ok).toBe(false);
    expect(codes(parseJson('{} {}'))).toEqual(['syntax.trailing-content']);
  });
});

describe('analyzeJson', () => {
  it('attaches the pointer of the closest node to each diagnostic', () => {
    const result = analyzeJson('{"list": [{"id": 1, "id": 2}], "n": 90071992547409930}');
    expect(result.diagnostics.map((d) => [d.code, d.pointer])).toEqual([
      ['strict.duplicate-key', '/list/0/id'],
      ['strict.unsafe-integer', '/n'],
    ]);
  });
});

describe('decodeStringContent', () => {
  it('decodes all escapes', () => {
    expect(decodeStringContent('a\\"b\\\\c\\/d\\b\\f\\n\\r\\t\\u00e9\\ud83d\\ude00')).toBe(
      'a"b\\c/d\b\f\n\r\té😀',
    );
    expect(decodeStringContent('plain')).toBe('plain');
  });
});
