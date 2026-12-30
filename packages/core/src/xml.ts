/**
 * Small, non-validating XML 1.0 parser for the XML ↔ JSON conversion (plan: M4). It builds a plain
 * tree of elements and text with offsets, decodes the five predefined entities and character
 * references, and normalizes line ends and attribute whitespace as XML 1.0 §2.11 and §3.3.3 say.
 *
 * Document type declarations with an internal subset are refused, so entity expansion attacks and
 * external entities cannot happen; references to any other entity are errors. Namespaces are not
 * resolved here: names keep their prefixes and `xmlns` attributes stay attributes (see
 * `resolveNamespace`).
 */

export interface XmlAttribute {
  readonly name: string;
  readonly value: string;
}

export interface XmlElement {
  readonly type: 'element';
  readonly name: string;
  readonly attributes: readonly XmlAttribute[];
  readonly children: readonly XmlChild[];
  /** Offset of the `<` of the start tag. */
  readonly start: number;
}

export interface XmlText {
  readonly type: 'text';
  readonly value: string;
  /** True when the text came from a CDATA section. */
  readonly cdata: boolean;
  readonly start: number;
}

export interface XmlComment {
  readonly type: 'comment';
  readonly start: number;
}

export interface XmlProcessingInstruction {
  readonly type: 'pi';
  readonly target: string;
  readonly start: number;
}

export type XmlChild = XmlElement | XmlText | XmlComment | XmlProcessingInstruction;

export type XmlErrorCode =
  | 'empty'
  | 'unexpected-end'
  | 'unexpected-character'
  | 'invalid-character'
  | 'mismatched-tag'
  | 'duplicate-attribute'
  | 'undefined-entity'
  | 'invalid-reference'
  | 'dtd-unsupported'
  | 'content-after-root'
  | 'text-outside-root'
  | 'depth';

export interface XmlParseOptions {
  /** Maximum element nesting. Deeper input is rejected with `depth`. */
  readonly maxDepth?: number;
}

export type XmlParseResult =
  | {
      readonly ok: true;
      readonly root: XmlElement;
      /** Comments and processing instructions outside the root element (the XML declaration excluded). */
      readonly prologComments: number;
      readonly prologInstructions: number;
      readonly doctype: boolean;
    }
  | {
      readonly ok: false;
      readonly code: XmlErrorCode;
      /** Offset of the problem in the source text. */
      readonly offset: number;
      /** Name of the element or entity involved, when there is one. */
      readonly name?: string;
    };

export const DEFAULT_XML_MAX_DEPTH = 1000;

class XmlError extends Error {
  readonly code: XmlErrorCode;
  readonly offset: number;
  readonly detail: string | undefined;
  constructor(code: XmlErrorCode, offset: number, detail?: string) {
    super(code);
    this.code = code;
    this.offset = offset;
    this.detail = detail;
  }
}

/** True for code points allowed by the XML 1.0 `Char` production. */
export function isXmlChar(code: number): boolean {
  return (
    code === 0x9 ||
    code === 0xa ||
    code === 0xd ||
    (code >= 0x20 && code <= 0xd7ff) ||
    (code >= 0xe000 && code <= 0xfffd) ||
    (code >= 0x10000 && code <= 0x10ffff)
  );
}

function isNameStart(code: number): boolean {
  return (
    (code >= 0x61 && code <= 0x7a) ||
    (code >= 0x41 && code <= 0x5a) ||
    code === 0x5f ||
    code === 0x3a ||
    (code >= 0xc0 && code !== 0xd7 && code !== 0xf7 && code !== 0x37e && code < 0xfffe)
  );
}

function isNameChar(code: number): boolean {
  return (
    isNameStart(code) ||
    (code >= 0x30 && code <= 0x39) ||
    code === 0x2d ||
    code === 0x2e ||
    code === 0xb7
  );
}

function isSpace(code: number): boolean {
  return code === 0x20 || code === 0x9 || code === 0xa || code === 0xd;
}

const PREDEFINED: Readonly<Record<string, string>> = {
  lt: '<',
  gt: '>',
  amp: '&',
  quot: '"',
  apos: "'",
};

interface OpenElement {
  readonly name: string;
  readonly attributes: XmlAttribute[];
  readonly children: XmlChild[];
  readonly start: number;
}

/** Parses an XML document. Never throws. */
export function parseXml(source: string, options: XmlParseOptions = {}): XmlParseResult {
  try {
    return new Parser(source, options.maxDepth ?? DEFAULT_XML_MAX_DEPTH).document();
  } catch (error) {
    if (error instanceof XmlError) {
      return error.detail === undefined
        ? { ok: false, code: error.code, offset: error.offset }
        : { ok: false, code: error.code, offset: error.offset, name: error.detail };
    }
    throw error;
  }
}

class Parser {
  private pos = 0;
  private readonly src: string;
  private readonly maxDepth: number;

  constructor(source: string, maxDepth: number) {
    this.src = source;
    this.maxDepth = maxDepth;
  }

  document(): XmlParseResult {
    const src = this.src;
    if (src.charCodeAt(0) === 0xfeff) {
      this.pos = 1;
    }
    let comments = 0;
    let instructions = 0;
    let doctype = false;
    let root: XmlElement | null = null;
    while (this.pos < src.length) {
      const code = src.charCodeAt(this.pos);
      if (isSpace(code)) {
        this.pos += 1;
        continue;
      }
      if (code !== 0x3c) {
        throw new XmlError(root ? 'content-after-root' : 'text-outside-root', this.pos);
      }
      if (src.startsWith('<?', this.pos)) {
        const target = this.instruction();
        if (target.toLowerCase() !== 'xml') {
          instructions += 1;
        }
        continue;
      }
      if (src.startsWith('<!--', this.pos)) {
        this.comment();
        comments += 1;
        continue;
      }
      if (src.startsWith('<!DOCTYPE', this.pos)) {
        if (root || doctype) {
          throw new XmlError('unexpected-character', this.pos);
        }
        this.doctype();
        doctype = true;
        continue;
      }
      if (root) {
        throw new XmlError('content-after-root', this.pos);
      }
      root = this.element();
    }
    if (!root) {
      throw new XmlError(src.trim().length === 0 ? 'empty' : 'unexpected-end', src.length);
    }
    return {
      ok: true,
      root,
      prologComments: comments,
      prologInstructions: instructions,
      doctype,
    };
  }

  private expect(text: string): void {
    if (!this.src.startsWith(text, this.pos)) {
      throw new XmlError(
        this.pos >= this.src.length ? 'unexpected-end' : 'unexpected-character',
        this.pos,
      );
    }
    this.pos += text.length;
  }

  private skipSpace(): boolean {
    const start = this.pos;
    while (this.pos < this.src.length && isSpace(this.src.charCodeAt(this.pos))) {
      this.pos += 1;
    }
    return this.pos > start;
  }

  private name(): string {
    const src = this.src;
    const start = this.pos;
    const first = src.codePointAt(start);
    if (first === undefined) {
      throw new XmlError('unexpected-end', start);
    }
    if (!isNameStart(first)) {
      throw new XmlError('unexpected-character', start);
    }
    this.pos += first > 0xffff ? 2 : 1;
    for (;;) {
      const code = src.codePointAt(this.pos);
      if (code === undefined || !isNameChar(code)) {
        break;
      }
      this.pos += code > 0xffff ? 2 : 1;
    }
    return src.slice(start, this.pos);
  }

  /** Skips to just after `end`, checking that the skipped text holds only XML characters. */
  private skipPast(end: string): number {
    const found = this.src.indexOf(end, this.pos);
    if (found < 0) {
      throw new XmlError('unexpected-end', this.src.length);
    }
    this.checkChars(this.pos, found);
    this.pos = found + end.length;
    return found;
  }

  private checkChars(from: number, to: number): void {
    const src = this.src;
    for (let k = from; k < to; k += 1) {
      const code = src.charCodeAt(k);
      if (code < 0x20 ? code !== 0x9 && code !== 0xa && code !== 0xd : code >= 0xd800) {
        if (code >= 0xd800 && code <= 0xdbff) {
          const low = src.charCodeAt(k + 1);
          if (low >= 0xdc00 && low <= 0xdfff) {
            k += 1;
            continue;
          }
          throw new XmlError('invalid-character', k);
        }
        if ((code >= 0xdc00 && code <= 0xdfff) || code === 0xfffe || code === 0xffff) {
          throw new XmlError('invalid-character', k);
        }
        if (code < 0x20) {
          throw new XmlError('invalid-character', k);
        }
      }
    }
  }

  private instruction(): string {
    this.pos += 2;
    const target = this.name();
    this.skipPast('?>');
    return target;
  }

  private comment(): void {
    this.pos += 4;
    this.skipPast('-->');
  }

  private doctype(): void {
    this.pos += '<!DOCTYPE'.length;
    const src = this.src;
    let quote = 0;
    while (this.pos < src.length) {
      const code = src.charCodeAt(this.pos);
      if (quote !== 0) {
        if (code === quote) {
          quote = 0;
        }
      } else if (code === 0x22 || code === 0x27) {
        quote = code;
      } else if (code === 0x5b) {
        // An internal subset can declare entities; it is refused rather than half-supported.
        throw new XmlError('dtd-unsupported', this.pos);
      } else if (code === 0x3e) {
        this.pos += 1;
        return;
      }
      this.pos += 1;
    }
    throw new XmlError('unexpected-end', src.length);
  }

  /** Decodes references in `raw` (text or attribute value) starting at source offset `base`. */
  private decode(raw: string, base: number): string {
    if (!raw.includes('&')) {
      return raw;
    }
    let out = '';
    let i = 0;
    while (i < raw.length) {
      const amp = raw.indexOf('&', i);
      if (amp < 0) {
        out += raw.slice(i);
        break;
      }
      out += raw.slice(i, amp);
      const semi = raw.indexOf(';', amp + 1);
      if (semi < 0) {
        throw new XmlError('invalid-reference', base + amp);
      }
      const body = raw.slice(amp + 1, semi);
      if (body.startsWith('#')) {
        const hex = body[1] === 'x';
        const digits = body.slice(hex ? 2 : 1);
        const valid = hex ? /^[0-9A-Fa-f]{1,6}$/.test(digits) : /^[0-9]{1,7}$/.test(digits);
        const code = valid ? Number.parseInt(digits, hex ? 16 : 10) : -1;
        if (!isXmlChar(code)) {
          throw new XmlError('invalid-reference', base + amp);
        }
        out += String.fromCodePoint(code);
      } else {
        const value = PREDEFINED[body];
        if (value === undefined) {
          throw new XmlError('undefined-entity', base + amp, body);
        }
        out += value;
      }
      i = semi + 1;
    }
    return out;
  }

  private attributeValue(): string {
    const src = this.src;
    const quote = src[this.pos];
    if (quote !== '"' && quote !== "'") {
      throw new XmlError(
        this.pos >= src.length ? 'unexpected-end' : 'unexpected-character',
        this.pos,
      );
    }
    this.pos += 1;
    const start = this.pos;
    const end = src.indexOf(quote, start);
    if (end < 0) {
      throw new XmlError('unexpected-end', src.length);
    }
    const lt = src.indexOf('<', start);
    if (lt >= 0 && lt < end) {
      throw new XmlError('unexpected-character', lt);
    }
    this.checkChars(start, end);
    this.pos = end + 1;
    // Line ends become LF, then every white space character becomes a space (XML 1.0 §3.3.3);
    // character references are decoded after that, so `&#xA;` survives.
    const normalized = src
      .slice(start, end)
      .replace(/\r\n?/g, '\n')
      .replace(/[\t\n]/g, ' ');
    return this.decode(normalized, start);
  }

  /** Parses the start tag at `pos`; returns the element and whether it was empty (`/>`). */
  private startTag(): { element: OpenElement; empty: boolean } {
    const start = this.pos;
    this.pos += 1;
    const name = this.name();
    const attributes: XmlAttribute[] = [];
    const seen = new Set<string>();
    for (;;) {
      const spaced = this.skipSpace();
      const src = this.src;
      if (src.startsWith('/>', this.pos)) {
        this.pos += 2;
        return { element: { name, attributes, children: [], start }, empty: true };
      }
      if (src.charCodeAt(this.pos) === 0x3e) {
        this.pos += 1;
        return { element: { name, attributes, children: [], start }, empty: false };
      }
      if (!spaced) {
        throw new XmlError(
          this.pos >= src.length ? 'unexpected-end' : 'unexpected-character',
          this.pos,
        );
      }
      const attrStart = this.pos;
      const attrName = this.name();
      this.skipSpace();
      this.expect('=');
      this.skipSpace();
      const value = this.attributeValue();
      if (seen.has(attrName)) {
        throw new XmlError('duplicate-attribute', attrStart, attrName);
      }
      seen.add(attrName);
      attributes.push({ name: attrName, value });
    }
  }

  private element(): XmlElement {
    const src = this.src;
    const first = this.startTag();
    const stack: OpenElement[] = [];
    if (first.empty) {
      return freeze(first.element);
    }
    stack.push(first.element);
    let finished: XmlElement | null = null;
    while (stack.length > 0) {
      const current = stack[stack.length - 1];
      if (!current) {
        break;
      }
      if (this.pos >= src.length) {
        throw new XmlError('unexpected-end', src.length);
      }
      if (src.charCodeAt(this.pos) !== 0x3c) {
        const start = this.pos;
        const lt = src.indexOf('<', start);
        const end = lt < 0 ? src.length : lt;
        this.checkChars(start, end);
        const raw = src.slice(start, end).replace(/\r\n?/g, '\n');
        this.pos = end;
        current.children.push({
          type: 'text',
          value: this.decode(raw, start),
          cdata: false,
          start,
        });
        continue;
      }
      if (src.startsWith('</', this.pos)) {
        const at = this.pos;
        this.pos += 2;
        const name = this.name();
        this.skipSpace();
        this.expect('>');
        if (name !== current.name) {
          throw new XmlError('mismatched-tag', at, current.name);
        }
        stack.pop();
        const done = freeze(current);
        const parent = stack[stack.length - 1];
        if (parent) {
          parent.children.push(done);
        } else {
          finished = done;
        }
        continue;
      }
      if (src.startsWith('<!--', this.pos)) {
        const start = this.pos;
        this.comment();
        current.children.push({ type: 'comment', start });
        continue;
      }
      if (src.startsWith('<![CDATA[', this.pos)) {
        const start = this.pos;
        this.pos += 9;
        const contentStart = this.pos;
        const end = this.skipPast(']]>');
        current.children.push({
          type: 'text',
          value: src.slice(contentStart, end).replace(/\r\n?/g, '\n'),
          cdata: true,
          start,
        });
        continue;
      }
      if (src.startsWith('<?', this.pos)) {
        const start = this.pos;
        const target = this.instruction();
        current.children.push({ type: 'pi', target, start });
        continue;
      }
      if (src.startsWith('<!', this.pos)) {
        throw new XmlError('unexpected-character', this.pos);
      }
      const child = this.startTag();
      if (child.empty) {
        current.children.push(freeze(child.element));
        continue;
      }
      if (stack.length >= this.maxDepth) {
        throw new XmlError('depth', child.element.start);
      }
      stack.push(child.element);
    }
    if (!finished) {
      throw new XmlError('unexpected-end', src.length);
    }
    return finished;
  }
}

function freeze(open: OpenElement): XmlElement {
  return {
    type: 'element',
    name: open.name,
    attributes: open.attributes,
    children: open.children,
    start: open.start,
  };
}

/** Splits a qualified name into prefix and local part. */
export function splitQName(name: string): { readonly prefix: string; readonly local: string } {
  const colon = name.indexOf(':');
  return colon < 0
    ? { prefix: '', local: name }
    : { prefix: name.slice(0, colon), local: name.slice(colon + 1) };
}

/** Namespace bindings in scope: prefix (`''` for the default namespace) → namespace URI. */
export type NamespaceScope = ReadonlyMap<string, string>;

/** Adds the `xmlns` declarations of `element` to `scope`. */
export function enterNamespaces(scope: NamespaceScope, element: XmlElement): NamespaceScope {
  let next: Map<string, string> | null = null;
  for (const attribute of element.attributes) {
    if (attribute.name === 'xmlns' || attribute.name.startsWith('xmlns:')) {
      next ??= new Map(scope);
      next.set(attribute.name === 'xmlns' ? '' : attribute.name.slice(6), attribute.value);
    }
  }
  return next ?? scope;
}

/** Namespace URI of an element name in `scope` (`''` when it has none), or null for an unbound prefix. */
export function resolveNamespace(scope: NamespaceScope, name: string): string | null {
  const { prefix } = splitQName(name);
  if (prefix === 'xml') {
    return 'http://www.w3.org/XML/1998/namespace';
  }
  const uri = scope.get(prefix);
  return uri ?? (prefix === '' ? '' : null);
}
