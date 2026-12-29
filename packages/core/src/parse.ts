/**
 * Source-preserving JSON parser with offsets (ADR-0003).
 *
 * The parse model is a compact index in typed arrays, not a tree of JavaScript objects, so that
 * large documents stay cheap in memory and can live in a worker. Values are never converted with
 * `JSON.parse`: numbers keep their raw lexemes, duplicate keys stay visible, and every node has a
 * UTF-16 offset range into the source text (AGENTS.md §5).
 *
 * Accepted inputs: JSON (RFC 8259), JSON with comments and trailing commas (labelled JSONC), and
 * JSON Lines (one value per line, labelled JSONL). Syntax errors stop parsing; interoperability
 * problems (RFC 7493 I-JSON) are reported as warnings and never stop parsing (AGENTS.md §8).
 */

import {
  makeDiagnostic,
  type Diagnostic,
  type DiagnosticCode,
  type TextRange,
} from './diagnostics';

export const NodeKind = {
  Object: 0,
  Array: 1,
  String: 2,
  Number: 3,
  True: 4,
  False: 5,
  Null: 6,
} as const;

export type NodeKind = (typeof NodeKind)[keyof typeof NodeKind];

/** Marks a node that is not a member of an object. */
export const NO_KEY = 0xffffffff;

/** Format the caller expects, usually derived from the file name. `auto` detects JSON Lines. */
export type FormatHint = 'auto' | 'json' | 'jsonc' | 'jsonl';

/** Format the parser actually found. JSONC means JSON plus comments or trailing commas. */
export type DetectedFormat = 'json' | 'jsonc' | 'jsonl';

/**
 * Compact parse index. Node ids are assigned in document order (pre-order), so a container's
 * children have increasing ids and every node's descendants follow it.
 */
export interface JsonIndex {
  /** Number of nodes, including the synthetic JSON Lines root when present. */
  readonly count: number;
  /** Id of the root node. For JSON Lines this is a synthetic array whose items are the records. */
  readonly root: number;
  /** True when `root` is the synthetic JSON Lines container (not part of the source text). */
  readonly synthetic: boolean;
  readonly kind: Uint8Array;
  /** Value start offset (inclusive). */
  readonly start: Uint32Array;
  /** Value end offset (exclusive). */
  readonly end: Uint32Array;
  /** Offset of the key's opening quote, or `NO_KEY` for array items and roots. */
  readonly keyStart: Uint32Array;
  /** Offset just after the key's closing quote. */
  readonly keyEnd: Uint32Array;
  /** Parent id, or -1 for the root. */
  readonly parent: Int32Array;
  /** For containers: position of the first child id in `children`. */
  readonly childStart: Uint32Array;
  /** For containers: number of children. */
  readonly childCount: Uint32Array;
  /** Child ids of every container, contiguous per container, in document order. */
  readonly children: Uint32Array;
}

export interface ParseOptions {
  readonly format?: FormatHint;
  /** Maximum container nesting. Deeper input is rejected with `limit.depth`. */
  readonly maxDepth?: number;
  /** At most this many diagnostics are kept per code; `diagnosticCounts` holds the totals. */
  readonly maxDiagnosticsPerCode?: number;
}

export type ParseResult =
  | {
      readonly ok: true;
      readonly index: JsonIndex;
      readonly format: DetectedFormat;
      readonly hasBom: boolean;
      readonly diagnostics: readonly Diagnostic[];
      readonly diagnosticCounts: Readonly<Partial<Record<DiagnosticCode, number>>>;
    }
  | {
      readonly ok: false;
      readonly format: DetectedFormat;
      readonly hasBom: boolean;
      /** Contains exactly one error (the first one), plus warnings found before it. */
      readonly diagnostics: readonly Diagnostic[];
      readonly diagnosticCounts: Readonly<Partial<Record<DiagnosticCode, number>>>;
    };

export const DEFAULT_MAX_DEPTH = 10_000;
const DEFAULT_MAX_DIAGNOSTICS_PER_CODE = 200;

const MAX_SAFE_INTEGER_DIGITS = '9007199254740991';

// Character codes used by the scanner.
const C_TAB = 0x09;
const C_LF = 0x0a;
const C_CR = 0x0d;
const C_SPACE = 0x20;
const C_QUOTE = 0x22;
const C_PLUS = 0x2b;
const C_COMMA = 0x2c;
const C_MINUS = 0x2d;
const C_DOT = 0x2e;
const C_SLASH = 0x2f;
const C_0 = 0x30;
const C_9 = 0x39;
const C_COLON = 0x3a;
const C_STAR = 0x2a;
const C_LBRACKET = 0x5b;
const C_BACKSLASH = 0x5c;
const C_RBRACKET = 0x5d;
const C_LBRACE = 0x7b;
const C_RBRACE = 0x7d;
const C_LOWER_E = 0x65;
const C_UPPER_E = 0x45;

class ParseFailure {
  readonly diagnostic: Diagnostic;

  constructor(diagnostic: Diagnostic) {
    this.diagnostic = diagnostic;
  }
}

function growU32(array: Uint32Array, needed: number): Uint32Array {
  if (needed <= array.length) {
    return array;
  }
  const next = new Uint32Array(Math.max(needed, array.length * 2));
  next.set(array);
  return next;
}

function growI32(array: Int32Array, needed: number): Int32Array {
  if (needed <= array.length) {
    return array;
  }
  const next = new Int32Array(Math.max(needed, array.length * 2));
  next.set(array);
  return next;
}

function growU8(array: Uint8Array, needed: number): Uint8Array {
  if (needed <= array.length) {
    return array;
  }
  const next = new Uint8Array(Math.max(needed, array.length * 2));
  next.set(array);
  return next;
}

function isHex(code: number): boolean {
  return (
    (code >= C_0 && code <= C_9) || (code >= 0x41 && code <= 0x46) || (code >= 0x61 && code <= 0x66)
  );
}

function isNoncharacter(codePoint: number): boolean {
  return (codePoint >= 0xfdd0 && codePoint <= 0xfdef) || (codePoint & 0xfffe) === 0xfffe;
}

/** Returns a short excerpt of the token at `pos` for error messages. */
function tokenExcerpt(source: string, pos: number): string {
  const match = /^(?:[A-Za-z0-9_$.+-]{1,24}|[\s\S])/u.exec(source.slice(pos, pos + 24));
  return match ? match[0] : '';
}

/** Parser frame states. */
const S_OBJ_FIRST = 0; // after '{': key or '}'
const S_OBJ_KEY = 1; // after ',': key (or '}' with a trailing comma)
const S_OBJ_COLON = 2;
const S_OBJ_VALUE = 3;
const S_OBJ_NEXT = 4; // after a value: ',' or '}'
const S_ARR_FIRST = 5; // after '[': value or ']'
const S_ARR_VALUE = 6; // after ',': value (or ']' with a trailing comma)
const S_ARR_NEXT = 7;

interface Frame {
  readonly id: number;
  readonly isObject: boolean;
  state: number;
  readonly scratchBase: number;
  readonly keys: Set<string> | null;
  /** Pending key range for the next member value. */
  pendingKeyStart: number;
  pendingKeyEnd: number;
}

/**
 * Parses `source` into a {@link JsonIndex}. Never throws for malformed input; returns `ok: false`
 * with the first syntax error instead.
 */
export function parseJson(source: string, options: ParseOptions = {}): ParseResult {
  return new Parser(source, options).run();
}

class Parser {
  private readonly src: string;
  private readonly len: number;
  private readonly hint: FormatHint;
  private readonly maxDepth: number;
  private readonly maxPerCode: number;
  private pos = 0;

  private count = 0;
  private kind: Uint8Array;
  private start: Uint32Array;
  private end: Uint32Array;
  private keyStart: Uint32Array;
  private keyEnd: Uint32Array;
  private parent: Int32Array;
  private childStart: Uint32Array;
  private childCount: Uint32Array;
  private children: Uint32Array;
  private childrenLength = 0;
  private scratch: Uint32Array;
  private scratchLength = 0;

  private readonly stack: Frame[] = [];
  private readonly roots: number[] = [];
  private readonly diagnostics: Diagnostic[] = [];
  private readonly counts: Partial<Record<DiagnosticCode, number>> = {};
  private sawJsonc = false;
  private hasBom = false;

  constructor(source: string, options: ParseOptions) {
    this.src = source;
    this.len = source.length;
    this.hint = options.format ?? 'auto';
    this.maxDepth = options.maxDepth ?? DEFAULT_MAX_DEPTH;
    this.maxPerCode = options.maxDiagnosticsPerCode ?? DEFAULT_MAX_DIAGNOSTICS_PER_CODE;
    // A rough guess: one node per 8 characters. Arrays grow by doubling when the guess is low.
    const capacity = Math.max(64, Math.min(1 << 24, Math.ceil(source.length / 8)));
    this.kind = new Uint8Array(capacity);
    this.start = new Uint32Array(capacity);
    this.end = new Uint32Array(capacity);
    this.keyStart = new Uint32Array(capacity);
    this.keyEnd = new Uint32Array(capacity);
    this.parent = new Int32Array(capacity);
    this.childStart = new Uint32Array(capacity);
    this.childCount = new Uint32Array(capacity);
    this.children = new Uint32Array(capacity);
    this.scratch = new Uint32Array(1024);
  }

  run(): ParseResult {
    try {
      this.parseDocument();
    } catch (failure) {
      if (failure instanceof ParseFailure) {
        this.diagnostics.push(failure.diagnostic);
        this.counts[failure.diagnostic.code] = (this.counts[failure.diagnostic.code] ?? 0) + 1;
        return {
          ok: false,
          format: this.detectedFormat(),
          hasBom: this.hasBom,
          diagnostics: this.diagnostics,
          diagnosticCounts: this.counts,
        };
      }
      throw failure;
    }
    const index = this.finish();
    return {
      ok: true,
      index,
      format: this.detectedFormat(),
      hasBom: this.hasBom,
      diagnostics: this.diagnostics,
      diagnosticCounts: this.counts,
    };
  }

  private detectedFormat(): DetectedFormat {
    if (this.hint === 'jsonl' || this.roots.length > 1) {
      return 'jsonl';
    }
    return this.sawJsonc || this.hint === 'jsonc' ? 'jsonc' : 'json';
  }

  private warn(
    code: DiagnosticCode,
    range: TextRange,
    params: Record<string, string | number> = {},
  ) {
    const total = (this.counts[code] ?? 0) + 1;
    this.counts[code] = total;
    if (total <= this.maxPerCode) {
      const severity = code === 'strict.scalar-root' ? 'info' : 'warning';
      this.diagnostics.push(makeDiagnostic(severity, code, range, params));
    }
  }

  private fail(
    code: DiagnosticCode,
    range: TextRange,
    params: Record<string, string | number> = {},
  ): never {
    throw new ParseFailure(makeDiagnostic('error', code, range, params));
  }

  private parseDocument(): void {
    if (this.len > 0 && this.src.charCodeAt(0) === 0xfeff) {
      this.hasBom = true;
      this.warn('strict.bom', { start: 0, end: 1 });
      this.pos = 1;
    }
    this.skipTrivia();
    if (this.pos >= this.len) {
      this.fail('syntax.empty', { start: this.pos, end: this.pos });
    }
    for (;;) {
      this.roots.push(this.count);
      this.parseRootValue();
      const valueEnd = this.pos;
      const lineBreak = this.skipTrivia();
      if (this.pos >= this.len) {
        break;
      }
      const allowLines = this.hint === 'jsonl' || this.hint === 'auto';
      if (!allowLines || !lineBreak) {
        this.fail(
          'syntax.trailing-content',
          { start: this.pos, end: this.pos + 1 },
          { token: tokenExcerpt(this.src, this.pos), offset: valueEnd },
        );
      }
    }
    if (this.roots.length === 1 && this.hint !== 'jsonl') {
      const root = this.roots[0] ?? 0;
      const rootKind = this.kind[root];
      if (rootKind !== NodeKind.Object && rootKind !== NodeKind.Array) {
        this.warn('strict.scalar-root', { start: this.start[root] ?? 0, end: this.end[root] ?? 0 });
      }
    }
  }

  /** Parses one complete top-level value, including all nested containers. */
  private parseRootValue(): void {
    this.parseValue(NO_KEY, NO_KEY, -1);
    while (this.stack.length > 0) {
      this.step();
    }
  }

  private newNode(kind: NodeKind, start: number, keyStart: number, keyEnd: number, parent: number) {
    const id = this.count;
    const needed = id + 1;
    if (needed > this.kind.length) {
      this.kind = growU8(this.kind, needed);
      this.start = growU32(this.start, needed);
      this.end = growU32(this.end, needed);
      this.keyStart = growU32(this.keyStart, needed);
      this.keyEnd = growU32(this.keyEnd, needed);
      this.parent = growI32(this.parent, needed);
      this.childStart = growU32(this.childStart, needed);
      this.childCount = growU32(this.childCount, needed);
    }
    this.kind[id] = kind;
    this.start[id] = start;
    this.keyStart[id] = keyStart;
    this.keyEnd[id] = keyEnd;
    this.parent[id] = parent;
    this.count = needed;
    if (parent >= 0) {
      this.scratch = growU32(this.scratch, this.scratchLength + 1);
      this.scratch[this.scratchLength] = id;
      this.scratchLength += 1;
    }
    return id;
  }

  /** Parses a value at the current position. Containers push a frame and return immediately. */
  private parseValue(keyStart: number, keyEnd: number, parent: number): void {
    const pos = this.pos;
    if (pos >= this.len) {
      this.failUnexpectedEnd();
    }
    const c = this.src.charCodeAt(pos);
    if (c === C_LBRACE || c === C_LBRACKET) {
      if (this.stack.length >= this.maxDepth) {
        this.fail('limit.depth', { start: pos, end: pos + 1 }, { limit: this.maxDepth });
      }
      const isObject = c === C_LBRACE;
      const id = this.newNode(
        isObject ? NodeKind.Object : NodeKind.Array,
        pos,
        keyStart,
        keyEnd,
        parent,
      );
      this.stack.push({
        id,
        isObject,
        state: isObject ? S_OBJ_FIRST : S_ARR_FIRST,
        scratchBase: this.scratchLength,
        keys: isObject ? new Set<string>() : null,
        pendingKeyStart: NO_KEY,
        pendingKeyEnd: NO_KEY,
      });
      this.pos = pos + 1;
      return;
    }
    let kind: NodeKind;
    let end: number;
    if (c === C_QUOTE) {
      kind = NodeKind.String;
      end = this.scanString(pos).end;
    } else if (c === C_MINUS || (c >= C_0 && c <= C_9)) {
      kind = NodeKind.Number;
      end = this.scanNumber(pos);
    } else if (this.src.startsWith('true', pos)) {
      kind = NodeKind.True;
      end = pos + 4;
    } else if (this.src.startsWith('false', pos)) {
      kind = NodeKind.False;
      end = pos + 5;
    } else if (this.src.startsWith('null', pos)) {
      kind = NodeKind.Null;
      end = pos + 4;
    } else {
      this.fail(
        'syntax.unexpected-token',
        { start: pos, end: pos + Math.max(1, tokenExcerpt(this.src, pos).length) },
        { token: tokenExcerpt(this.src, pos) },
      );
    }
    const id = this.newNode(kind, pos, keyStart, keyEnd, parent);
    this.end[id] = end;
    this.pos = end;
  }

  private failUnexpectedEnd(): never {
    const open = this.stack[this.stack.length - 1];
    const openAt = open ? (this.start[open.id] ?? 0) : this.pos;
    this.fail(
      'syntax.unexpected-end',
      { start: this.len, end: this.len },
      { bracket: open ? (open.isObject ? '{' : '[') : '', offset: openAt },
    );
  }

  /** Advances the innermost open container by one token. */
  private step(): void {
    const frame = this.stack[this.stack.length - 1];
    if (!frame) {
      return;
    }
    this.skipTrivia();
    if (this.pos >= this.len) {
      this.failUnexpectedEnd();
    }
    const pos = this.pos;
    const c = this.src.charCodeAt(pos);
    switch (frame.state) {
      case S_OBJ_FIRST:
      case S_OBJ_KEY: {
        if (c === C_RBRACE) {
          if (frame.state === S_OBJ_KEY) {
            this.sawJsonc = true;
            this.warn('strict.trailing-comma', { start: pos - 1, end: pos });
          }
          this.close(frame, pos);
          return;
        }
        if (c !== C_QUOTE) {
          this.fail(
            'syntax.expected-key',
            { start: pos, end: pos + 1 },
            { token: tokenExcerpt(this.src, pos) },
          );
        }
        const scanned = this.scanString(pos);
        const raw = this.src.slice(pos + 1, scanned.end - 1);
        const key = scanned.hasEscape ? decodeStringContent(raw) : raw;
        if (frame.keys) {
          if (frame.keys.has(key)) {
            this.warn('strict.duplicate-key', { start: pos, end: scanned.end }, { key });
          } else {
            frame.keys.add(key);
          }
        }
        frame.pendingKeyStart = pos;
        frame.pendingKeyEnd = scanned.end;
        frame.state = S_OBJ_COLON;
        this.pos = scanned.end;
        return;
      }
      case S_OBJ_COLON: {
        if (c !== C_COLON) {
          this.fail(
            'syntax.expected-colon',
            { start: pos, end: pos + 1 },
            { token: tokenExcerpt(this.src, pos) },
          );
        }
        frame.state = S_OBJ_VALUE;
        this.pos = pos + 1;
        return;
      }
      case S_OBJ_VALUE: {
        frame.state = S_OBJ_NEXT;
        this.parseValue(frame.pendingKeyStart, frame.pendingKeyEnd, frame.id);
        return;
      }
      case S_ARR_FIRST:
      case S_ARR_VALUE: {
        if (c === C_RBRACKET) {
          if (frame.state === S_ARR_VALUE) {
            this.sawJsonc = true;
            this.warn('strict.trailing-comma', { start: pos - 1, end: pos });
          }
          this.close(frame, pos);
          return;
        }
        frame.state = S_ARR_NEXT;
        this.parseValue(NO_KEY, NO_KEY, frame.id);
        return;
      }
      case S_OBJ_NEXT:
      case S_ARR_NEXT: {
        const closer = frame.isObject ? C_RBRACE : C_RBRACKET;
        if (c === C_COMMA) {
          frame.state = frame.isObject ? S_OBJ_KEY : S_ARR_VALUE;
          this.pos = pos + 1;
          // Remember where the comma was so a trailing comma warning points at it.
          this.skipTrivia();
          if (this.pos < this.len && this.src.charCodeAt(this.pos) === closer) {
            this.sawJsonc = true;
            this.warn('strict.trailing-comma', { start: pos, end: pos + 1 });
            this.close(frame, this.pos);
          }
          return;
        }
        if (c === closer) {
          this.close(frame, pos);
          return;
        }
        this.fail(
          'syntax.expected-comma-or-close',
          { start: pos, end: pos + 1 },
          { token: tokenExcerpt(this.src, pos), bracket: frame.isObject ? '}' : ']' },
        );
      }
    }
  }

  private close(frame: Frame, closerPos: number): void {
    const id = frame.id;
    this.end[id] = closerPos + 1;
    const n = this.scratchLength - frame.scratchBase;
    this.children = growU32(this.children, this.childrenLength + n);
    this.children.set(
      this.scratch.subarray(frame.scratchBase, this.scratchLength),
      this.childrenLength,
    );
    this.childStart[id] = this.childrenLength;
    this.childCount[id] = n;
    this.childrenLength += n;
    this.scratchLength = frame.scratchBase;
    this.stack.pop();
    this.pos = closerPos + 1;
  }

  /**
   * Skips whitespace and comments. Returns true when a line break was crossed (used to accept JSON
   * Lines records). Comments are accepted with a warning and make the document JSONC.
   */
  private skipTrivia(): boolean {
    let lineBreak = false;
    const src = this.src;
    while (this.pos < this.len) {
      const c = src.charCodeAt(this.pos);
      if (c === C_SPACE || c === C_TAB || c === C_CR) {
        this.pos += 1;
      } else if (c === C_LF) {
        lineBreak = true;
        this.pos += 1;
      } else if (c === C_SLASH) {
        const next = src.charCodeAt(this.pos + 1);
        const begin = this.pos;
        if (next === C_SLASH) {
          let i = this.pos + 2;
          while (i < this.len && src.charCodeAt(i) !== C_LF && src.charCodeAt(i) !== C_CR) {
            i += 1;
          }
          this.pos = i;
        } else if (next === C_STAR) {
          const close = src.indexOf('*/', this.pos + 2);
          if (close < 0) {
            this.fail('syntax.unterminated-comment', { start: begin, end: this.len });
          }
          if (src.slice(this.pos, close).includes('\n')) {
            lineBreak = true;
          }
          this.pos = close + 2;
        } else {
          return lineBreak;
        }
        this.sawJsonc = true;
        this.warn('strict.comment', { start: begin, end: this.pos });
      } else {
        return lineBreak;
      }
    }
    return lineBreak;
  }

  /** Scans a string token starting at the opening quote. Returns the offset after the closing quote. */
  private scanString(begin: number): { end: number; hasEscape: boolean } {
    const src = this.src;
    const len = this.len;
    let i = begin + 1;
    let hasEscape = false;
    for (;;) {
      if (i >= len) {
        this.fail('syntax.unterminated-string', { start: begin, end: len });
      }
      const c = src.charCodeAt(i);
      if (c === C_QUOTE) {
        return { end: i + 1, hasEscape };
      }
      if (c === C_BACKSLASH) {
        hasEscape = true;
        const e = src.charCodeAt(i + 1);
        if (e === 0x75 /* u */) {
          const unit = this.readHex4(i, begin);
          if (unit >= 0xd800 && unit <= 0xdbff) {
            // A high surrogate must be followed by an escaped low surrogate.
            let low = -1;
            if (src.charCodeAt(i + 6) === C_BACKSLASH && src.charCodeAt(i + 7) === 0x75) {
              low = this.readHex4(i + 6, begin);
            }
            if (low >= 0xdc00 && low <= 0xdfff) {
              const codePoint = 0x10000 + ((unit - 0xd800) << 10) + (low - 0xdc00);
              if (isNoncharacter(codePoint)) {
                this.warn('strict.noncharacter', { start: i, end: i + 12 });
              }
              i += 12;
            } else {
              this.warn('strict.lone-surrogate', { start: i, end: i + 6 });
              i += 6;
            }
          } else {
            if (unit >= 0xdc00 && unit <= 0xdfff) {
              this.warn('strict.lone-surrogate', { start: i, end: i + 6 });
            } else if (isNoncharacter(unit)) {
              this.warn('strict.noncharacter', { start: i, end: i + 6 });
            }
            i += 6;
          }
        } else if (
          e === C_QUOTE ||
          e === C_BACKSLASH ||
          e === C_SLASH ||
          e === 0x62 ||
          e === 0x66 ||
          e === 0x6e ||
          e === 0x72 ||
          e === 0x74
        ) {
          i += 2;
        } else {
          this.fail(
            'syntax.invalid-escape',
            { start: i, end: Math.min(len, i + 2) },
            { token: src.slice(i, i + 2) },
          );
        }
        continue;
      }
      if (c < C_SPACE) {
        this.fail(
          'syntax.control-character',
          { start: i, end: i + 1 },
          { code: `U+${c.toString(16).toUpperCase().padStart(4, '0')}` },
        );
      }
      if (c >= 0xd800 && c <= 0xdfff) {
        const next = src.charCodeAt(i + 1);
        if (c <= 0xdbff && next >= 0xdc00 && next <= 0xdfff) {
          const codePoint = 0x10000 + ((c - 0xd800) << 10) + (next - 0xdc00);
          if (isNoncharacter(codePoint)) {
            this.warn('strict.noncharacter', { start: i, end: i + 2 });
          }
          i += 2;
          continue;
        }
        this.warn('strict.lone-surrogate', { start: i, end: i + 1 });
      } else if (c >= 0xfdd0 && isNoncharacter(c)) {
        this.warn('strict.noncharacter', { start: i, end: i + 1 });
      }
      i += 1;
    }
  }

  private readHex4(backslash: number, stringBegin: number): number {
    const src = this.src;
    for (let k = 2; k < 6; k += 1) {
      if (!isHex(src.charCodeAt(backslash + k))) {
        if (backslash + k >= this.len) {
          this.fail('syntax.unterminated-string', { start: stringBegin, end: this.len });
        }
        this.fail(
          'syntax.invalid-escape',
          { start: backslash, end: Math.min(this.len, backslash + 6) },
          { token: src.slice(backslash, backslash + 6) },
        );
      }
    }
    return Number.parseInt(src.slice(backslash + 2, backslash + 6), 16);
  }

  /** Scans a number per RFC 8259 §6 and checks I-JSON range and precision (RFC 7493 §2.2). */
  private scanNumber(begin: number): number {
    const src = this.src;
    let i = begin;
    if (src.charCodeAt(i) === C_MINUS) {
      i += 1;
    }
    const intStart = i;
    const first = src.charCodeAt(i);
    if (first === C_0) {
      i += 1;
      const after = src.charCodeAt(i);
      if (after >= C_0 && after <= C_9) {
        this.failNumber(begin, i);
      }
    } else if (first >= 0x31 && first <= C_9) {
      while (i < this.len && src.charCodeAt(i) >= C_0 && src.charCodeAt(i) <= C_9) {
        i += 1;
      }
    } else {
      this.failNumber(begin, i);
    }
    const intEnd = i;
    let isInteger = true;
    let fracStart = i;
    let fracEnd = i;
    let hasExponent = false;
    if (src.charCodeAt(i) === C_DOT) {
      isInteger = false;
      i += 1;
      fracStart = i;
      while (i < this.len && src.charCodeAt(i) >= C_0 && src.charCodeAt(i) <= C_9) {
        i += 1;
      }
      if (i === fracStart) {
        this.failNumber(begin, i);
      }
      fracEnd = i;
    }
    const e = src.charCodeAt(i);
    if (e === C_LOWER_E || e === C_UPPER_E) {
      isInteger = false;
      hasExponent = true;
      i += 1;
      const sign = src.charCodeAt(i);
      if (sign === C_PLUS || sign === C_MINUS) {
        i += 1;
      }
      const expStart = i;
      while (i < this.len && src.charCodeAt(i) >= C_0 && src.charCodeAt(i) <= C_9) {
        i += 1;
      }
      if (i === expStart) {
        this.failNumber(begin, i);
      }
    }
    const range = { start: begin, end: i };
    if (isInteger) {
      const digits = intEnd - intStart;
      if (digits > 16 || (digits === 16 && src.slice(intStart, intEnd) > MAX_SAFE_INTEGER_DIGITS)) {
        this.warn('strict.unsafe-integer', range, { value: src.slice(begin, i) });
      }
      return i;
    }
    // Significant digits of the mantissa, without leading and trailing zeros. Counted on the
    // character codes: numbers are the hottest path in coordinate-heavy documents.
    let firstNonZero = -1;
    let lastNonZero = -1;
    for (let k = intStart; k < fracEnd; k += 1) {
      const code = src.charCodeAt(k);
      if (code > C_0 && code <= C_9) {
        if (firstNonZero < 0) {
          firstNonZero = k;
        }
        lastNonZero = k;
      }
    }
    let significant = 0;
    if (firstNonZero >= 0) {
      significant = lastNonZero - firstNonZero + 1;
      if (firstNonZero < intEnd && lastNonZero >= fracStart) {
        significant -= 1; // the decimal point
      }
    }
    // Without an exponent, overflow or underflow needs hundreds of digits; skip the conversion.
    if (hasExponent || fracEnd - intStart > 300) {
      const raw = src.slice(begin, i);
      const value = Number(raw);
      if (!Number.isFinite(value)) {
        this.warn('strict.number-overflow', range, { value: raw });
        return i;
      }
      if (value === 0 && significant > 0) {
        this.warn('strict.number-underflow', range, { value: raw });
        return i;
      }
    }
    if (significant > 17) {
      this.warn('strict.precision-loss', range, { value: src.slice(begin, i) });
    }
    return i;
  }

  private failNumber(begin: number, at: number): never {
    let end = at;
    while (end < this.len && /[0-9A-Za-z.+-]/.test(this.src[end] ?? '')) {
      end += 1;
    }
    this.fail(
      'syntax.invalid-number',
      { start: begin, end: Math.max(end, begin + 1) },
      { token: this.src.slice(begin, Math.max(end, begin + 1)) },
    );
  }

  private finish(): JsonIndex {
    let root = this.roots[0] ?? 0;
    let synthetic = false;
    if (this.roots.length > 1 || this.hint === 'jsonl') {
      // JSON Lines: wrap the records in a synthetic array spanning the whole text.
      synthetic = true;
      root = this.newNode(NodeKind.Array, 0, NO_KEY, NO_KEY, -1);
      this.end[root] = this.len;
      this.children = growU32(this.children, this.childrenLength + this.roots.length);
      this.childStart[root] = this.childrenLength;
      this.childCount[root] = this.roots.length;
      for (const record of this.roots) {
        this.children[this.childrenLength] = record;
        this.childrenLength += 1;
        this.parent[record] = root;
      }
    }
    const n = this.count;
    // Copy into exact-size arrays when growth left a lot of slack, so the index retains only what
    // it uses (the worker keeps it for the life of the document).
    const fit = <T extends Uint8Array | Uint32Array | Int32Array>(array: T, length: number): T =>
      (array.length > length + (length >> 3) + 1024
        ? array.slice(0, length)
        : array.subarray(0, length)) as T;
    return {
      count: n,
      root,
      synthetic,
      kind: fit(this.kind, n),
      start: fit(this.start, n),
      end: fit(this.end, n),
      keyStart: fit(this.keyStart, n),
      keyEnd: fit(this.keyEnd, n),
      parent: fit(this.parent, n),
      childStart: fit(this.childStart, n),
      childCount: fit(this.childCount, n),
      children: fit(this.children, this.childrenLength),
    };
  }
}

/**
 * Decodes the content of a JSON string token (without the quotes). Assumes the token was already
 * validated by the scanner. Lone surrogates are kept as is, so the result may not be well-formed
 * UTF-16; callers that display it should not assume otherwise.
 */
export function decodeStringContent(raw: string): string {
  if (!raw.includes('\\')) {
    return raw;
  }
  let out = '';
  let i = 0;
  while (i < raw.length) {
    const slash = raw.indexOf('\\', i);
    if (slash < 0) {
      out += raw.slice(i);
      break;
    }
    out += raw.slice(i, slash);
    const e = raw[slash + 1];
    switch (e) {
      case 'b':
        out += '\b';
        break;
      case 'f':
        out += '\f';
        break;
      case 'n':
        out += '\n';
        break;
      case 'r':
        out += '\r';
        break;
      case 't':
        out += '\t';
        break;
      case 'u':
        out += String.fromCharCode(Number.parseInt(raw.slice(slash + 2, slash + 6), 16));
        i = slash + 6;
        continue;
      default:
        out += e ?? '';
    }
    i = slash + 2;
  }
  return out;
}
