/**
 * I-Regexp (RFC 9485) for the JSONPath `match()` and `search()` functions (RFC 9535 §2.4.6–7).
 *
 * The pattern is checked against the I-Regexp grammar (RFC 9485 §3) and translated to an
 * ECMAScript `RegExp` with the `u` flag as RFC 9485 §5.3 describes: every literal character is
 * written as a `\u{...}` escape, and `.` becomes `[^\n\r]`. Building a `RegExp` is not code
 * evaluation, so this stays within the CSP (AGENTS.md §4.2). A pattern outside the grammar yields
 * `null`, which makes `match()` and `search()` false.
 */

const CATEGORY_SUFFIXES: Readonly<Record<string, string>> = {
  L: 'lmotu',
  M: 'cen',
  N: 'dlo',
  P: 'cdefios',
  Z: 'lps',
  S: 'ckmo',
  C: 'cfno',
};

/** Characters that SingleCharEsc may escape (RFC 9485 §3). */
const SINGLE_ESCAPES = new Set([
  '(',
  ')',
  '*',
  '+',
  '-',
  '.',
  '?',
  '[',
  '\\',
  ']',
  '^',
  'n',
  'r',
  't',
  '{',
  '|',
  '}',
]);

class Invalid extends Error {}

function literal(codePoint: number): string {
  return `\\u{${codePoint.toString(16)}}`;
}

class Translator {
  private i = 0;

  constructor(private readonly pattern: string) {}

  private code(): number {
    return this.pattern.codePointAt(this.i) ?? -1;
  }

  private advance(codePoint: number): void {
    this.i += codePoint > 0xffff ? 2 : 1;
  }

  translate(): string {
    const out = this.regexp();
    if (this.i !== this.pattern.length) {
      throw new Invalid();
    }
    return out;
  }

  private regexp(): string {
    let out = this.branch();
    while (this.code() === 0x7c /* | */) {
      this.i += 1;
      out += `|${this.branch()}`;
    }
    return out;
  }

  private branch(): string {
    let out = '';
    for (;;) {
      const c = this.code();
      if (c < 0 || c === 0x7c || c === 0x29 /* ) */) {
        return out;
      }
      out += this.atom();
      out += this.quantifier();
    }
  }

  private quantifier(): string {
    const c = this.code();
    if (c === 0x2a || c === 0x2b || c === 0x3f) {
      this.i += 1;
      return String.fromCharCode(c);
    }
    if (c !== 0x7b /* { */) {
      return '';
    }
    this.i += 1;
    const min = this.digits();
    let out = `{${min}`;
    if (this.code() === 0x2c /* , */) {
      this.i += 1;
      out += ',';
      if (this.code() !== 0x7d) {
        const max = this.digits();
        if (Number(max) < Number(min)) {
          throw new Invalid();
        }
        out += max;
      }
    }
    if (this.code() !== 0x7d) {
      throw new Invalid();
    }
    this.i += 1;
    return `${out}}`;
  }

  private digits(): string {
    const start = this.i;
    while (this.code() >= 0x30 && this.code() <= 0x39) {
      this.i += 1;
    }
    if (this.i === start) {
      throw new Invalid();
    }
    return this.pattern.slice(start, this.i);
  }

  private atom(): string {
    const c = this.code();
    switch (c) {
      case 0x28: {
        this.i += 1;
        const inner = this.regexp();
        if (this.code() !== 0x29) {
          throw new Invalid();
        }
        this.i += 1;
        return `(?:${inner})`;
      }
      case 0x2e:
        this.i += 1;
        return '[^\\n\\r]';
      case 0x5b:
        return this.classExpr();
      case 0x5c:
        return this.escape();
      case 0x29:
      case 0x2a:
      case 0x2b:
      case 0x3f:
      case 0x5d:
      case 0x7b:
      case 0x7c:
      case 0x7d:
        throw new Invalid();
      default:
        if (c >= 0xd800 && c <= 0xdfff) {
          throw new Invalid();
        }
        this.advance(c);
        return literal(c);
    }
  }

  /** `\` escapes: SingleCharEsc or a category escape. Returns the ECMAScript form. */
  private escape(): string {
    this.i += 1;
    const c = this.code();
    if (c === 0x70 /* p */ || c === 0x50 /* P */) {
      this.i += 1;
      if (this.code() !== 0x7b) {
        throw new Invalid();
      }
      this.i += 1;
      const major = this.pattern[this.i] ?? '';
      const suffixes = CATEGORY_SUFFIXES[major];
      if (suffixes === undefined) {
        throw new Invalid();
      }
      this.i += 1;
      let name = major;
      const next = this.pattern[this.i] ?? '';
      if (next !== '}') {
        if (!suffixes.includes(next)) {
          throw new Invalid();
        }
        name += next;
        this.i += 1;
      }
      if (this.code() !== 0x7d) {
        throw new Invalid();
      }
      this.i += 1;
      return `\\${c === 0x70 ? 'p' : 'P'}{${name}}`;
    }
    const ch = String.fromCodePoint(Math.max(c, 0));
    if (c < 0 || !SINGLE_ESCAPES.has(ch)) {
      throw new Invalid();
    }
    this.i += 1;
    if (ch === 'n') {
      return '\\n';
    }
    if (ch === 'r') {
      return '\\r';
    }
    if (ch === 't') {
      return '\\t';
    }
    return literal(c);
  }

  /** One class character (CCchar), as a code point, or a category escape string. */
  private classChar(): { readonly point: number } | { readonly escape: string } {
    const c = this.code();
    if (c === 0x5c) {
      const save = this.i;
      const next = this.pattern.codePointAt(this.i + 1) ?? -1;
      if (next === 0x70 || next === 0x50) {
        return { escape: this.escape() };
      }
      this.i = save + 1;
      const ch = String.fromCodePoint(Math.max(next, 0));
      if (next < 0 || !SINGLE_ESCAPES.has(ch)) {
        throw new Invalid();
      }
      this.i += 1;
      const point = ch === 'n' ? 0x0a : ch === 'r' ? 0x0d : ch === 't' ? 0x09 : next;
      return { point };
    }
    if (c < 0 || c === 0x2d || c === 0x5b || c === 0x5d || (c >= 0xd800 && c <= 0xdfff)) {
      throw new Invalid();
    }
    this.advance(c);
    return { point: c };
  }

  private classExpr(): string {
    this.i += 1;
    let out = '[';
    if (this.code() === 0x5e /* ^ */) {
      this.i += 1;
      out += '^';
    }
    let first = true;
    for (;;) {
      const c = this.code();
      if (c < 0) {
        throw new Invalid();
      }
      if (c === 0x5d) {
        if (first) {
          // "[]" and "[^]" are not I-Regexp.
          throw new Invalid();
        }
        this.i += 1;
        return `${out}]`;
      }
      if (c === 0x2d /* - */) {
        // A hyphen is allowed only first or last.
        const last = this.pattern.codePointAt(this.i + 1) === 0x5d;
        if (!first && !last) {
          throw new Invalid();
        }
        this.i += 1;
        out += literal(0x2d);
        first = false;
        continue;
      }
      first = false;
      const low = this.classChar();
      if ('escape' in low) {
        out += low.escape;
        continue;
      }
      if (this.code() === 0x2d && this.pattern.codePointAt(this.i + 1) !== 0x5d) {
        this.i += 1;
        const high = this.classChar();
        if ('escape' in high || high.point < low.point) {
          throw new Invalid();
        }
        out += `${literal(low.point)}-${literal(high.point)}`;
      } else {
        out += literal(low.point);
      }
    }
  }
}

/**
 * Compiles an I-Regexp pattern. `whole` anchors it for `match()`; otherwise it is a search.
 * Returns `null` when the pattern is not valid I-Regexp.
 */
export function compileIRegexp(pattern: string, whole: boolean): RegExp | null {
  try {
    const body = new Translator(pattern).translate();
    return new RegExp(whole ? `^(?:${body})$` : body, 'u');
  } catch {
    return null;
  }
}
