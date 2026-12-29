/**
 * JSONPath queries (RFC 9535) over a {@link JsonIndex}.
 *
 * The parser follows the ABNF of RFC 9535 §2 and its well-typedness rules (§2.4.3); a query that
 * breaks either is rejected with a position. Evaluation works on node ids, so every result keeps
 * its offsets and pointer, and the source text is never converted with `JSON.parse`. Nothing here
 * compiles code: regular expressions for `match()` and `search()` are I-Regexp (RFC 9485) patterns
 * translated to `RegExp` (see `iregexp.ts`).
 *
 * Choices where RFC 9535 assumes I-JSON input:
 * - A name selector selects every member with that name, so duplicate keys yield several nodes.
 *   Comparisons and `value()` use the last member with a name, as `JSON.parse` would.
 * - Numbers are compared as IEEE 754 doubles, so integers beyond 2^53 may compare equal.
 */

import { compileIRegexp } from './iregexp';
import { NodeKind, decodeStringContent, type JsonIndex } from './parse';
import { keyOf } from './navigate';

/** Why a query was rejected. Each code has the message key `jsonpath.error.<code>`. */
export type JsonPathErrorCode =
  | 'syntax'
  | 'trailing'
  | 'integer-range'
  | 'unknown-function'
  | 'function-arity'
  | 'function-argument'
  | 'function-result'
  | 'not-singular'
  | 'not-comparable';

export interface JsonPathError {
  readonly code: JsonPathErrorCode;
  /** UTF-16 offset in the query text. */
  readonly position: number;
}

type Literal = string | number | boolean | null;

type Selector =
  | { readonly type: 'name'; readonly name: string }
  | { readonly type: 'wildcard' }
  | { readonly type: 'index'; readonly index: number }
  | {
      readonly type: 'slice';
      readonly start: number | null;
      readonly end: number | null;
      readonly step: number | null;
    }
  | { readonly type: 'filter'; readonly expr: LogicalExpr };

interface Segment {
  readonly descendant: boolean;
  readonly selectors: readonly Selector[];
  /** Written as `.name` or as `[...]` without blank space inside the brackets. */
  readonly tight: boolean;
}

interface Query {
  readonly relative: boolean;
  readonly segments: readonly Segment[];
}

type FunctionName = 'length' | 'count' | 'match' | 'search' | 'value';

interface FunctionCall {
  readonly name: FunctionName;
  readonly args: readonly Argument[];
}

type Argument =
  | { readonly type: 'literal'; readonly value: Literal }
  | { readonly type: 'query'; readonly query: Query }
  | { readonly type: 'logical'; readonly expr: LogicalExpr }
  | { readonly type: 'function'; readonly call: FunctionCall };

type Comparable =
  | { readonly type: 'literal'; readonly value: Literal }
  | { readonly type: 'query'; readonly query: Query }
  | { readonly type: 'function'; readonly call: FunctionCall };

type ComparisonOp = '==' | '!=' | '<' | '<=' | '>' | '>=';

type LogicalExpr =
  | { readonly type: 'or'; readonly items: readonly LogicalExpr[] }
  | { readonly type: 'and'; readonly items: readonly LogicalExpr[] }
  | { readonly type: 'not'; readonly expr: LogicalExpr }
  | {
      readonly type: 'compare';
      readonly op: ComparisonOp;
      readonly left: Comparable;
      readonly right: Comparable;
    }
  | { readonly type: 'exists'; readonly query: Query }
  | { readonly type: 'test'; readonly call: FunctionCall };

/** A parsed, well-typed query. Opaque to callers. */
export interface JsonPathQuery {
  readonly text: string;
  readonly ast: Query;
}

export type ParseJsonPathResult =
  | { readonly ok: true; readonly query: JsonPathQuery }
  | { readonly ok: false; readonly error: JsonPathError };

type FunctionType = 'value' | 'logical' | 'nodes';

const FUNCTIONS: Readonly<
  Record<FunctionName, { readonly params: readonly FunctionType[]; readonly result: FunctionType }>
> = {
  length: { params: ['value'], result: 'value' },
  count: { params: ['nodes'], result: 'value' },
  match: { params: ['value', 'value'], result: 'logical' },
  search: { params: ['value', 'value'], result: 'logical' },
  value: { params: ['nodes'], result: 'value' },
};

const MAX_INT = 2 ** 53 - 1;

class QueryError {
  readonly code: JsonPathErrorCode;
  readonly position: number;

  constructor(code: JsonPathErrorCode, position: number) {
    this.code = code;
    this.position = position;
  }
}

function isBlank(c: number): boolean {
  return c === 0x20 || c === 0x09 || c === 0x0a || c === 0x0d;
}

function isDigit(c: number): boolean {
  return c >= 0x30 && c <= 0x39;
}

function isAlpha(c: number): boolean {
  return (c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a);
}

function isNameFirst(c: number): boolean {
  return isAlpha(c) || c === 0x5f || (c >= 0x80 && c <= 0xd7ff) || (c >= 0xe000 && c <= 0x10ffff);
}

function isHex(c: number): boolean {
  return isDigit(c) || (c >= 0x41 && c <= 0x46) || (c >= 0x61 && c <= 0x66);
}

function isSingular(query: Query): boolean {
  return query.segments.every(
    (segment) =>
      !segment.descendant &&
      segment.tight &&
      segment.selectors.length === 1 &&
      (segment.selectors[0]?.type === 'name' || segment.selectors[0]?.type === 'index'),
  );
}

/** Result of parsing one basic expression, before it is known whether it stands alone. */
type Primary =
  | { readonly type: 'literal'; readonly value: Literal; readonly at: number }
  | { readonly type: 'query'; readonly query: Query; readonly at: number }
  | { readonly type: 'function'; readonly call: FunctionCall; readonly at: number }
  | { readonly type: 'logical'; readonly expr: LogicalExpr; readonly at: number };

class Parser {
  private i = 0;

  constructor(private readonly text: string) {}

  private fail(code: JsonPathErrorCode = 'syntax', at = this.i): never {
    throw new QueryError(code, at);
  }

  private code(at = this.i): number {
    return this.text.codePointAt(at) ?? -1;
  }

  private char(at = this.i): number {
    return at < this.text.length ? this.text.charCodeAt(at) : -1;
  }

  private skipBlank(): boolean {
    const start = this.i;
    while (isBlank(this.char())) {
      this.i += 1;
    }
    return this.i > start;
  }

  private eat(literal: string): boolean {
    if (this.text.startsWith(literal, this.i)) {
      this.i += literal.length;
      return true;
    }
    return false;
  }

  private expect(literal: string): void {
    if (!this.eat(literal)) {
      this.fail();
    }
  }

  parseQuery(): Query {
    if (!this.eat('$')) {
      this.fail();
    }
    const segments = this.parseSegments();
    if (this.i !== this.text.length) {
      this.fail('trailing');
    }
    return { relative: false, segments };
  }

  private parseSegments(): Segment[] {
    const segments: Segment[] = [];
    for (;;) {
      const save = this.i;
      this.skipBlank();
      const c = this.char();
      if (c === 0x2e /* . */) {
        if (this.char(this.i + 1) === 0x2e) {
          this.i += 2;
          segments.push(this.parseDescendant());
        } else {
          this.i += 1;
          segments.push(this.parseDotted());
        }
      } else if (c === 0x5b /* [ */) {
        segments.push(this.parseBracketed(false));
      } else {
        this.i = save;
        return segments;
      }
    }
  }

  private parseDotted(): Segment {
    if (this.eat('*')) {
      return { descendant: false, selectors: [{ type: 'wildcard' }], tight: true };
    }
    return {
      descendant: false,
      selectors: [{ type: 'name', name: this.parseShorthand() }],
      tight: true,
    };
  }

  private parseDescendant(): Segment {
    if (this.char() === 0x5b) {
      return this.parseBracketed(true);
    }
    if (this.eat('*')) {
      return { descendant: true, selectors: [{ type: 'wildcard' }], tight: true };
    }
    return {
      descendant: true,
      selectors: [{ type: 'name', name: this.parseShorthand() }],
      tight: true,
    };
  }

  private parseShorthand(): string {
    const start = this.i;
    const first = this.code();
    if (!isNameFirst(first)) {
      this.fail();
    }
    this.i += first > 0xffff ? 2 : 1;
    for (;;) {
      const c = this.code();
      if (c < 0 || !(isNameFirst(c) || isDigit(c))) {
        break;
      }
      this.i += c > 0xffff ? 2 : 1;
    }
    return this.text.slice(start, this.i);
  }

  private parseBracketed(descendant: boolean): Segment {
    this.expect('[');
    let tight = !this.skipBlank();
    const selectors: Selector[] = [this.parseSelector()];
    for (;;) {
      if (this.skipBlank()) {
        tight = false;
      }
      if (this.eat(']')) {
        return { descendant, selectors, tight };
      }
      this.expect(',');
      this.skipBlank();
      selectors.push(this.parseSelector());
    }
  }

  private parseSelector(): Selector {
    const c = this.char();
    if (c === 0x27 || c === 0x22) {
      return { type: 'name', name: this.parseString() };
    }
    if (c === 0x2a /* * */) {
      this.i += 1;
      return { type: 'wildcard' };
    }
    if (c === 0x3f /* ? */) {
      this.i += 1;
      this.skipBlank();
      return { type: 'filter', expr: this.parseLogical() };
    }
    // Index or slice.
    const start = this.parseOptionalInt();
    const save = this.i;
    this.skipBlank();
    if (this.char() !== 0x3a /* : */) {
      this.i = save;
      if (start === null) {
        this.fail();
      }
      return { type: 'index', index: start };
    }
    this.i += 1;
    this.skipBlank();
    const end = this.parseOptionalInt();
    const save2 = this.i;
    this.skipBlank();
    let step: number | null = null;
    if (this.char() === 0x3a) {
      this.i += 1;
      this.skipBlank();
      step = this.parseOptionalInt();
    } else {
      this.i = save2;
    }
    return { type: 'slice', start, end, step };
  }

  private parseOptionalInt(): number | null {
    const c = this.char();
    if (c !== 0x2d && !isDigit(c)) {
      return null;
    }
    const start = this.i;
    if (c === 0x2d) {
      this.i += 1;
    }
    if (this.char() === 0x30) {
      this.i += 1;
      if (isDigit(this.char()) || this.i - start === 2) {
        // Leading zero, or "-0".
        this.fail('syntax', start);
      }
    } else if (isDigit(this.char())) {
      while (isDigit(this.char())) {
        this.i += 1;
      }
    } else {
      this.fail();
    }
    const value = Number(this.text.slice(start, this.i));
    if (!Number.isSafeInteger(value) || Math.abs(value) > MAX_INT) {
      this.fail('integer-range', start);
    }
    return value;
  }

  private parseString(): string {
    const quote = this.char();
    this.i += 1;
    let out = '';
    for (;;) {
      const c = this.char();
      if (c < 0) {
        this.fail();
      }
      if (c === quote) {
        this.i += 1;
        return out;
      }
      if (c === 0x5c /* \ */) {
        out += this.parseEscape(quote);
        continue;
      }
      if (c < 0x20) {
        this.fail();
      }
      const cp = this.code();
      if (cp >= 0xd800 && cp <= 0xdfff) {
        // A lone surrogate is not a Unicode scalar value.
        this.fail();
      }
      out += String.fromCodePoint(cp);
      this.i += cp > 0xffff ? 2 : 1;
    }
  }

  private parseEscape(quote: number): string {
    const at = this.i;
    this.i += 1;
    const e = this.char();
    this.i += 1;
    switch (e) {
      case 0x62:
        return '\b';
      case 0x66:
        return '\f';
      case 0x6e:
        return '\n';
      case 0x72:
        return '\r';
      case 0x74:
        return '\t';
      case 0x2f:
        return '/';
      case 0x5c:
        return '\\';
      case 0x75: {
        const high = this.parseHex4(at);
        if (high >= 0xdc00 && high <= 0xdfff) {
          this.fail('syntax', at);
        }
        if (high >= 0xd800 && high <= 0xdbff) {
          if (!this.eat('\\u')) {
            this.fail('syntax', at);
          }
          const low = this.parseHex4(at);
          if (low < 0xdc00 || low > 0xdfff) {
            this.fail('syntax', at);
          }
          return String.fromCharCode(high, low);
        }
        return String.fromCharCode(high);
      }
      default:
        if (e === quote) {
          return String.fromCharCode(quote);
        }
        return this.fail('syntax', at);
    }
  }

  private parseHex4(at: number): number {
    for (let k = 0; k < 4; k += 1) {
      if (!isHex(this.char(this.i + k))) {
        this.fail('syntax', at);
      }
    }
    const value = Number.parseInt(this.text.slice(this.i, this.i + 4), 16);
    this.i += 4;
    return value;
  }

  // Filter expressions.

  private parseLogical(): LogicalExpr {
    return this.toLogical(this.parseOrPrimary());
  }

  /** Turns a primary into a logical expression, or rejects it (RFC 9535 §2.4.3). */
  private toLogical(primary: Primary): LogicalExpr {
    switch (primary.type) {
      case 'logical':
        return primary.expr;
      case 'query':
        return { type: 'exists', query: primary.query };
      case 'function':
        if (FUNCTIONS[primary.call.name].result === 'value') {
          this.fail('function-result', primary.at);
        }
        return { type: 'test', call: primary.call };
      case 'literal':
        return this.fail('syntax', primary.at);
    }
  }

  private parseOrPrimary(): Primary {
    const at = this.i;
    const first = this.parseAndPrimary();
    const items: LogicalExpr[] = [];
    for (;;) {
      const save = this.i;
      this.skipBlank();
      if (!this.eat('||')) {
        this.i = save;
        break;
      }
      if (items.length === 0) {
        items.push(this.toLogical(first));
      }
      this.skipBlank();
      items.push(this.toLogical(this.parseAndPrimary()));
    }
    return items.length === 0 ? first : { type: 'logical', expr: { type: 'or', items }, at };
  }

  private parseAndPrimary(): Primary {
    const at = this.i;
    const first = this.parseBasic();
    const items: LogicalExpr[] = [];
    for (;;) {
      const save = this.i;
      this.skipBlank();
      if (!this.eat('&&')) {
        this.i = save;
        break;
      }
      if (items.length === 0) {
        items.push(this.toLogical(first));
      }
      this.skipBlank();
      items.push(this.toLogical(this.parseBasic()));
    }
    return items.length === 0 ? first : { type: 'logical', expr: { type: 'and', items }, at };
  }

  private parseBasic(): Primary {
    const at = this.i;
    if (this.eat('!')) {
      this.skipBlank();
      if (this.eat('(')) {
        this.skipBlank();
        const expr = this.parseLogical();
        this.skipBlank();
        this.expect(')');
        return { type: 'logical', expr: { type: 'not', expr }, at };
      }
      const operand = this.parseOperand();
      if (operand.type === 'literal') {
        this.fail('syntax', operand.at);
      }
      return { type: 'logical', expr: { type: 'not', expr: this.toLogical(operand) }, at };
    }
    if (this.eat('(')) {
      this.skipBlank();
      const expr = this.parseLogical();
      this.skipBlank();
      this.expect(')');
      return { type: 'logical', expr, at };
    }
    const left = this.parseOperand();
    const save = this.i;
    this.skipBlank();
    const op = this.parseComparisonOp();
    if (op === null) {
      this.i = save;
      return left;
    }
    this.skipBlank();
    const right = this.parseOperand();
    return {
      type: 'logical',
      expr: { type: 'compare', op, left: this.toComparable(left), right: this.toComparable(right) },
      at,
    };
  }

  private parseComparisonOp(): ComparisonOp | null {
    for (const op of ['==', '!=', '<=', '>=', '<', '>'] as const) {
      if (this.eat(op)) {
        return op;
      }
    }
    return null;
  }

  private toComparable(primary: Primary): Comparable {
    switch (primary.type) {
      case 'literal':
        return { type: 'literal', value: primary.value };
      case 'query':
        if (!isSingular(primary.query)) {
          this.fail('not-singular', primary.at);
        }
        return { type: 'query', query: primary.query };
      case 'function':
        if (FUNCTIONS[primary.call.name].result !== 'value') {
          this.fail('function-result', primary.at);
        }
        return { type: 'function', call: primary.call };
      case 'logical':
        return this.fail('not-comparable', primary.at);
    }
  }

  /** A literal, a query, or a function call. */
  private parseOperand(): Primary {
    const at = this.i;
    const c = this.char();
    if (c === 0x24 /* $ */ || c === 0x40 /* @ */) {
      this.i += 1;
      return { type: 'query', query: { relative: c === 0x40, segments: this.parseSegments() }, at };
    }
    if (c === 0x27 || c === 0x22) {
      return { type: 'literal', value: this.parseString(), at };
    }
    if (c === 0x2d || isDigit(c)) {
      return { type: 'literal', value: this.parseNumber(), at };
    }
    if (c >= 0x61 && c <= 0x7a) {
      const start = this.i;
      while (
        (this.char() >= 0x61 && this.char() <= 0x7a) ||
        this.char() === 0x5f ||
        isDigit(this.char())
      ) {
        this.i += 1;
      }
      const word = this.text.slice(start, this.i);
      if (this.char() === 0x28 /* ( */) {
        return { type: 'function', call: this.parseCall(word, start), at };
      }
      if (word === 'true') {
        return { type: 'literal', value: true, at };
      }
      if (word === 'false') {
        return { type: 'literal', value: false, at };
      }
      if (word === 'null') {
        return { type: 'literal', value: null, at };
      }
    }
    return this.fail('syntax', at);
  }

  private parseNumber(): number {
    const start = this.i;
    this.eat('-');
    if (this.char() === 0x30) {
      this.i += 1;
      if (isDigit(this.char())) {
        this.fail('syntax', start);
      }
    } else if (isDigit(this.char())) {
      while (isDigit(this.char())) {
        this.i += 1;
      }
    } else {
      this.fail('syntax', start);
    }
    if (this.eat('.')) {
      if (!isDigit(this.char())) {
        this.fail();
      }
      while (isDigit(this.char())) {
        this.i += 1;
      }
    }
    if (this.char() === 0x65 || this.char() === 0x45) {
      this.i += 1;
      if (this.char() === 0x2b || this.char() === 0x2d) {
        this.i += 1;
      }
      if (!isDigit(this.char())) {
        this.fail();
      }
      while (isDigit(this.char())) {
        this.i += 1;
      }
    }
    return Number(this.text.slice(start, this.i));
  }

  private parseCall(name: string, at: number): FunctionCall {
    if (!(name in FUNCTIONS)) {
      this.fail('unknown-function', at);
    }
    const fn = name as FunctionName;
    const { params } = FUNCTIONS[fn];
    this.expect('(');
    this.skipBlank();
    const args: Argument[] = [];
    if (!this.eat(')')) {
      for (;;) {
        const argAt = this.i;
        const type = params[args.length];
        const primary = this.parseOrPrimary();
        if (type === undefined) {
          this.fail('function-arity', argAt);
        }
        args.push(this.toArgument(primary, type));
        this.skipBlank();
        if (this.eat(')')) {
          break;
        }
        this.expect(',');
        this.skipBlank();
      }
    }
    if (args.length !== params.length) {
      this.fail('function-arity', at);
    }
    return { name: fn, args };
  }

  /** Checks an argument against its parameter type (RFC 9535 §2.4.3). */
  private toArgument(primary: Primary, type: FunctionType): Argument {
    switch (type) {
      case 'value':
        if (primary.type === 'literal') {
          return { type: 'literal', value: primary.value };
        }
        if (primary.type === 'query' && isSingular(primary.query)) {
          return { type: 'query', query: primary.query };
        }
        if (primary.type === 'function' && FUNCTIONS[primary.call.name].result === 'value') {
          return { type: 'function', call: primary.call };
        }
        return this.fail('function-argument', primary.at);
      case 'nodes':
        if (primary.type === 'query') {
          return { type: 'query', query: primary.query };
        }
        return this.fail('function-argument', primary.at);
      case 'logical':
        if (primary.type === 'literal') {
          return this.fail('function-argument', primary.at);
        }
        if (primary.type === 'function' && FUNCTIONS[primary.call.name].result === 'value') {
          return this.fail('function-argument', primary.at);
        }
        return { type: 'logical', expr: this.toLogical(primary) };
    }
  }
}

/** Parses and type-checks a JSONPath query (RFC 9535). */
export function parseJsonPath(text: string): ParseJsonPathResult {
  try {
    return { ok: true, query: { text, ast: new Parser(text).parseQuery() } };
  } catch (error) {
    if (error instanceof QueryError) {
      return { ok: false, error: { code: error.code, position: error.position } };
    }
    throw error;
  }
}

// Evaluation.

export interface EvaluateOptions {
  /** Stop after this many node visits (descendants, filters, comparisons). */
  readonly maxSteps?: number;
}

export type EvaluateResult =
  | { readonly ok: true; readonly nodes: readonly number[] }
  | { readonly ok: false; readonly reason: 'budget' };

const NOTHING = Symbol('nothing');

/** A value in a filter: a node, a literal, or Nothing (RFC 9535 §2.4.1). */
type FilterValue = { readonly node: number } | { readonly literal: Literal } | typeof NOTHING;

class BudgetExceeded extends Error {}

/** Compares strings by Unicode scalar values (RFC 9535 §2.3.5.2.2), not UTF-16 code units. */
function compareCodePoints(a: string, b: string): number {
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    const x = a.codePointAt(i) ?? 0;
    const y = b.codePointAt(j) ?? 0;
    if (x !== y) {
      return x < y ? -1 : 1;
    }
    i += x > 0xffff ? 2 : 1;
    j += y > 0xffff ? 2 : 1;
  }
  return i < a.length ? 1 : j < b.length ? -1 : 0;
}

function codePointLength(text: string): number {
  let count = 0;
  for (let i = 0; i < text.length; i += 1) {
    const c = text.charCodeAt(i);
    if (c >= 0xd800 && c <= 0xdbff) {
      const d = text.charCodeAt(i + 1);
      if (d >= 0xdc00 && d <= 0xdfff) {
        i += 1;
      }
    }
    count += 1;
  }
  return count;
}

class Evaluator {
  private steps = 0;
  private readonly regexps = new Map<string, RegExp | null>();

  constructor(
    private readonly index: JsonIndex,
    private readonly source: string,
    private readonly maxSteps: number,
  ) {}

  private step(): void {
    this.steps += 1;
    if (this.steps > this.maxSteps) {
      throw new BudgetExceeded();
    }
  }

  private kind(id: number): number {
    return this.index.kind[id] ?? NodeKind.Null;
  }

  private children(id: number): Uint32Array {
    const first = this.index.childStart[id] ?? 0;
    const count = this.index.childCount[id] ?? 0;
    return this.index.children.subarray(first, first + count);
  }

  private stringOf(id: number): string {
    return decodeStringContent(
      this.source.slice((this.index.start[id] ?? 0) + 1, (this.index.end[id] ?? 0) - 1),
    );
  }

  private numberOf(id: number): number {
    return Number(this.source.slice(this.index.start[id] ?? 0, this.index.end[id] ?? 0));
  }

  run(query: Query, root: number, current: number): number[] {
    let nodes: number[] = [query.relative ? current : root];
    for (const segment of query.segments) {
      const next: number[] = [];
      for (const node of nodes) {
        if (segment.descendant) {
          this.descend(node, segment.selectors, next, root);
        } else {
          for (const selector of segment.selectors) {
            this.select(node, selector, next, root);
          }
        }
      }
      nodes = next;
    }
    return nodes;
  }

  private descend(node: number, selectors: readonly Selector[], out: number[], root: number): void {
    // Pre-order: the node itself, then its descendants in document order.
    const stack = [node];
    while (stack.length > 0) {
      const current = stack.pop() ?? 0;
      this.step();
      for (const selector of selectors) {
        this.select(current, selector, out, root);
      }
      const kind = this.kind(current);
      if (kind === NodeKind.Object || kind === NodeKind.Array) {
        const kids = this.children(current);
        for (let k = kids.length - 1; k >= 0; k -= 1) {
          stack.push(kids[k] ?? 0);
        }
      }
    }
  }

  private select(node: number, selector: Selector, out: number[], root: number): void {
    const kind = this.kind(node);
    switch (selector.type) {
      case 'name':
        if (kind === NodeKind.Object) {
          for (const child of this.children(node)) {
            if (keyOf(this.index, this.source, child) === selector.name) {
              out.push(child);
            }
          }
        }
        return;
      case 'wildcard':
        if (kind === NodeKind.Object || kind === NodeKind.Array) {
          for (const child of this.children(node)) {
            out.push(child);
          }
        }
        return;
      case 'index':
        if (kind === NodeKind.Array) {
          const kids = this.children(node);
          const position = selector.index < 0 ? kids.length + selector.index : selector.index;
          if (position >= 0 && position < kids.length) {
            out.push(kids[position] ?? 0);
          }
        }
        return;
      case 'slice':
        if (kind === NodeKind.Array) {
          this.slice(this.children(node), selector, out);
        }
        return;
      case 'filter':
        if (kind === NodeKind.Object || kind === NodeKind.Array) {
          for (const child of this.children(node)) {
            this.step();
            if (this.test(selector.expr, root, child)) {
              out.push(child);
            }
          }
        }
        return;
    }
  }

  /** RFC 9535 §2.3.4.2.2. */
  private slice(
    kids: Uint32Array,
    selector: { start: number | null; end: number | null; step: number | null },
    out: number[],
  ): void {
    const len = kids.length;
    const step = selector.step ?? 1;
    if (step === 0) {
      return;
    }
    const normalize = (value: number) => (value >= 0 ? value : len + value);
    if (step > 0) {
      const start = normalize(selector.start ?? 0);
      const end = normalize(selector.end ?? len);
      const lower = Math.min(Math.max(start, 0), len);
      const upper = Math.min(Math.max(end, 0), len);
      for (let i = lower; i < upper; i += step) {
        out.push(kids[i] ?? 0);
      }
    } else {
      const start = normalize(selector.start ?? len - 1);
      const end = normalize(selector.end ?? -len - 1);
      const upper = Math.min(Math.max(start, -1), len - 1);
      const lower = Math.min(Math.max(end, -1), len - 1);
      for (let i = upper; lower < i; i += step) {
        out.push(kids[i] ?? 0);
      }
    }
  }

  private test(expr: LogicalExpr, root: number, current: number): boolean {
    switch (expr.type) {
      case 'or':
        return expr.items.some((item) => this.test(item, root, current));
      case 'and':
        return expr.items.every((item) => this.test(item, root, current));
      case 'not':
        return !this.test(expr.expr, root, current);
      case 'exists':
        return this.run(expr.query, root, current).length > 0;
      case 'test':
        return this.callLogical(expr.call, root, current);
      case 'compare':
        return this.compare(
          expr.op,
          this.comparable(expr.left, root, current),
          this.comparable(expr.right, root, current),
        );
    }
  }

  private singular(query: Query, root: number, current: number): FilterValue {
    const nodes = this.run(query, root, current);
    // With duplicate keys a singular query can select more than one node; use the last one.
    const last = nodes[nodes.length - 1];
    return last === undefined ? NOTHING : { node: last };
  }

  private comparable(item: Comparable, root: number, current: number): FilterValue {
    switch (item.type) {
      case 'literal':
        return { literal: item.value };
      case 'query':
        return this.singular(item.query, root, current);
      case 'function':
        return this.callValue(item.call, root, current);
    }
  }

  private argumentValue(arg: Argument | undefined, root: number, current: number): FilterValue {
    if (!arg) {
      return NOTHING;
    }
    switch (arg.type) {
      case 'literal':
        return { literal: arg.value };
      case 'query':
        return this.singular(arg.query, root, current);
      case 'function':
        return this.callValue(arg.call, root, current);
      case 'logical':
        return NOTHING;
    }
  }

  private argumentNodes(arg: Argument | undefined, root: number, current: number): number[] {
    return arg?.type === 'query' ? this.run(arg.query, root, current) : [];
  }

  private callValue(call: FunctionCall, root: number, current: number): FilterValue {
    switch (call.name) {
      case 'length': {
        const value = this.argumentValue(call.args[0], root, current);
        if (value === NOTHING) {
          return NOTHING;
        }
        if ('literal' in value) {
          return typeof value.literal === 'string'
            ? { literal: codePointLength(value.literal) }
            : NOTHING;
        }
        const kind = this.kind(value.node);
        if (kind === NodeKind.String) {
          return { literal: codePointLength(this.stringOf(value.node)) };
        }
        if (kind === NodeKind.Array || kind === NodeKind.Object) {
          return { literal: this.memberCount(value.node) };
        }
        return NOTHING;
      }
      case 'count':
        return { literal: this.argumentNodes(call.args[0], root, current).length };
      case 'value': {
        const nodes = this.argumentNodes(call.args[0], root, current);
        const only = nodes[0];
        return nodes.length === 1 && only !== undefined ? { node: only } : NOTHING;
      }
      default:
        return NOTHING;
    }
  }

  private memberCount(id: number): number {
    if (this.kind(id) !== NodeKind.Object) {
      return this.index.childCount[id] ?? 0;
    }
    return this.members(id).size;
  }

  private callLogical(call: FunctionCall, root: number, current: number): boolean {
    if (call.name !== 'match' && call.name !== 'search') {
      return false;
    }
    const subject = this.stringValue(this.argumentValue(call.args[0], root, current));
    const pattern = this.stringValue(this.argumentValue(call.args[1], root, current));
    if (subject === null || pattern === null) {
      return false;
    }
    const key = `${call.name}\u0000${pattern}`;
    let regexp = this.regexps.get(key);
    if (regexp === undefined) {
      regexp = compileIRegexp(pattern, call.name === 'match');
      this.regexps.set(key, regexp);
    }
    return regexp !== null && regexp.test(subject);
  }

  private stringValue(value: FilterValue): string | null {
    if (value === NOTHING) {
      return null;
    }
    if ('literal' in value) {
      return typeof value.literal === 'string' ? value.literal : null;
    }
    return this.kind(value.node) === NodeKind.String ? this.stringOf(value.node) : null;
  }

  private compare(op: ComparisonOp, a: FilterValue, b: FilterValue): boolean {
    switch (op) {
      case '==':
        return this.equal(a, b);
      case '!=':
        return !this.equal(a, b);
      case '<':
        return this.less(a, b);
      case '<=':
        return this.less(a, b) || this.equal(a, b);
      case '>':
        return this.less(b, a);
      case '>=':
        return this.less(b, a) || this.equal(a, b);
    }
  }

  private scalar(value: FilterValue): Literal | undefined {
    if (value === NOTHING) {
      return undefined;
    }
    if ('literal' in value) {
      return value.literal;
    }
    switch (this.kind(value.node)) {
      case NodeKind.String:
        return this.stringOf(value.node);
      case NodeKind.Number:
        return this.numberOf(value.node);
      case NodeKind.True:
        return true;
      case NodeKind.False:
        return false;
      case NodeKind.Null:
        return null;
      default:
        return undefined;
    }
  }

  private less(a: FilterValue, b: FilterValue): boolean {
    const x = this.scalar(a);
    const y = this.scalar(b);
    if (typeof x === 'number' && typeof y === 'number') {
      return x < y;
    }
    if (typeof x === 'string' && typeof y === 'string') {
      return compareCodePoints(x, y) < 0;
    }
    return false;
  }

  private equal(a: FilterValue, b: FilterValue): boolean {
    if (a === NOTHING || b === NOTHING) {
      return a === b;
    }
    const aNode = 'node' in a ? a.node : null;
    const bNode = 'node' in b ? b.node : null;
    if (aNode !== null && bNode !== null) {
      return this.equalNodes(aNode, bNode);
    }
    // A literal is a scalar; a container node never equals one.
    if (
      (aNode !== null && this.isContainer(aNode)) ||
      (bNode !== null && this.isContainer(bNode))
    ) {
      return false;
    }
    return this.scalar(a) === this.scalar(b);
  }

  private isContainer(id: number): boolean {
    const kind = this.kind(id);
    return kind === NodeKind.Object || kind === NodeKind.Array;
  }

  /** Member values by name; the last member wins for duplicate names. */
  private members(id: number): Map<string, number> {
    const map = new Map<string, number>();
    for (const child of this.children(id)) {
      map.set(keyOf(this.index, this.source, child) ?? '', child);
    }
    return map;
  }

  private equalNodes(a: number, b: number): boolean {
    this.step();
    const ka = this.kind(a);
    const kb = this.kind(b);
    if (ka !== kb) {
      return false;
    }
    switch (ka) {
      case NodeKind.String:
        return this.stringOf(a) === this.stringOf(b);
      case NodeKind.Number:
        return this.numberOf(a) === this.numberOf(b);
      case NodeKind.Array: {
        const x = this.children(a);
        const y = this.children(b);
        if (x.length !== y.length) {
          return false;
        }
        for (let k = 0; k < x.length; k += 1) {
          if (!this.equalNodes(x[k] ?? 0, y[k] ?? 0)) {
            return false;
          }
        }
        return true;
      }
      case NodeKind.Object: {
        const x = this.members(a);
        const y = this.members(b);
        if (x.size !== y.size) {
          return false;
        }
        for (const [name, child] of x) {
          const other = y.get(name);
          if (other === undefined || !this.equalNodes(child, other)) {
            return false;
          }
        }
        return true;
      }
      default:
        return true;
    }
  }
}

/**
 * Evaluates a parsed query against an index. Results are node ids in the order RFC 9535 defines
 * (descendants in document order). For JSON Lines, `$` is the synthetic array of records.
 */
export function evaluateJsonPath(
  index: JsonIndex,
  source: string,
  query: JsonPathQuery,
  options: EvaluateOptions = {},
): EvaluateResult {
  const evaluator = new Evaluator(index, source, options.maxSteps ?? 50_000_000);
  try {
    return { ok: true, nodes: evaluator.run(query.ast, index.root, index.root) };
  } catch (error) {
    if (error instanceof BudgetExceeded) {
      return { ok: false, reason: 'budget' };
    }
    throw error;
  }
}
