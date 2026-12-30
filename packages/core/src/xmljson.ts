/**
 * XML ↔ JSON conversion (plan: M4, AGENTS.md §8).
 *
 * The default mapping is the XML representation of JSON defined by XPath and XQuery Functions and
 * Operators 3.1, §17.5 (`fn:json-to-xml` / `fn:xml-to-json`), which is lossless for JSON values.
 * Braceglass departs from the functions in three labelled ways so that nothing is lost: numbers
 * keep their lexemes (the functions go through `xs:double`), duplicate keys are kept (the functions
 * reject or drop them), and a string is marked `escaped` only when it holds a character that XML
 * cannot carry.
 *
 * Arbitrary XML becomes JSON through JsonML (array form): `["name", {attributes}, ...children]`.
 * Comments, processing instructions, and the document type declaration are not represented, and
 * are counted so that the user is told.
 */

import { keyOf } from './navigate';
import { NodeKind, decodeStringContent, type JsonIndex } from './parse';
import {
  enterNamespaces,
  isXmlChar,
  parseXml,
  resolveNamespace,
  splitQName,
  type NamespaceScope,
  type XmlChild,
  type XmlComment,
  type XmlElement,
  type XmlErrorCode,
  type XmlParseOptions,
  type XmlProcessingInstruction,
} from './xml';

/** Namespace of the XML representation of JSON (XPath Functions 3.1 §17.5). */
export const FN_NAMESPACE = 'http://www.w3.org/2005/xpath-functions';

export interface JsonToXmlOptions {
  /** Spaces per level (0 writes everything on one line). */
  readonly indent: number;
}

export interface JsonToXmlResult {
  readonly xml: string;
  /** Strings or keys written in escaped form because they hold characters XML cannot carry. */
  readonly escaped: number;
}

function escapeText(text: string): string {
  return text.replace(/[&<>\r]/g, (c) =>
    c === '&' ? '&amp;' : c === '<' ? '&lt;' : c === '>' ? '&gt;' : '&#xD;',
  );
}

function escapeAttribute(text: string): string {
  return text.replace(/[&<"\t\n\r]/g, (c) =>
    c === '&'
      ? '&amp;'
      : c === '<'
        ? '&lt;'
        : c === '"'
          ? '&quot;'
          : `&#x${c.charCodeAt(0).toString(16).toUpperCase()};`,
  );
}

/** True when every code point of `text` is an XML character (lone surrogates are not). */
function fitsXml(text: string): boolean {
  for (let k = 0; k < text.length; k += 1) {
    const code = text.charCodeAt(k);
    if (code >= 0x20 && code < 0xd800) {
      continue;
    }
    if (code >= 0xd800 && code <= 0xdbff) {
      const low = text.charCodeAt(k + 1);
      if (low >= 0xdc00 && low <= 0xdfff) {
        k += 1;
        continue;
      }
      return false;
    }
    if (!isXmlChar(code)) {
      return false;
    }
  }
  return true;
}

/** JSON escape form of `text` for `escaped="true"`: backslashes and non-XML characters escaped. */
function jsonEscapeForXml(text: string): string {
  let out = '';
  for (let k = 0; k < text.length; k += 1) {
    const code = text.charCodeAt(k);
    if (code === 0x5c) {
      out += '\\\\';
      continue;
    }
    if (code >= 0xd800 && code <= 0xdbff) {
      const low = text.charCodeAt(k + 1);
      if (low >= 0xdc00 && low <= 0xdfff) {
        out += text[k] ?? '';
        out += text[k + 1] ?? '';
        k += 1;
        continue;
      }
    }
    out +=
      isXmlChar(code) && !(code >= 0xd800 && code <= 0xdfff)
        ? (text[k] ?? '')
        : unicodeEscape(code);
  }
  return out;
}

function unicodeEscape(code: number): string {
  return `\\u${code.toString(16).toUpperCase().padStart(4, '0')}`;
}

interface WriteFrame {
  readonly id: number;
  readonly children: readonly number[];
  next: number;
  readonly tag: 'map' | 'array';
}

/**
 * Writes the document as the XML representation of JSON. JSON Lines records become the items of
 * an `array` element. Comments are not represented.
 */
export function jsonToXml(
  index: JsonIndex,
  source: string,
  options: JsonToXmlOptions,
): JsonToXmlResult {
  const parts: string[] = ['<?xml version="1.0" encoding="UTF-8"?>\n'];
  let escaped = 0;
  const indent = options.indent;
  const pad = (level: number) => (indent > 0 ? `\n${' '.repeat(indent * level)}` : '');

  const keyAttribute = (id: number, isMember: boolean): string => {
    if (!isMember) {
      return '';
    }
    const key = keyOf(index, source, id) ?? '';
    if (fitsXml(key)) {
      return ` key="${escapeAttribute(key)}"`;
    }
    escaped += 1;
    return ` escaped-key="true" key="${escapeAttribute(jsonEscapeForXml(key))}"`;
  };

  const namespace = (level: number) => (level === 0 ? ` xmlns="${FN_NAMESPACE}"` : '');

  /** Writes a scalar, or opens a container and returns its frame. */
  const open = (id: number, level: number, isMember: boolean): WriteFrame | null => {
    const kind = index.kind[id];
    const attrs = `${namespace(level)}${keyAttribute(id, isMember)}`;
    const start = index.start[id] ?? 0;
    const end = index.end[id] ?? 0;
    switch (kind) {
      case NodeKind.Object:
      case NodeKind.Array: {
        const tag = kind === NodeKind.Object ? 'map' : 'array';
        const first = index.childStart[id] ?? 0;
        const count = index.childCount[id] ?? 0;
        if (count === 0) {
          parts.push(`<${tag}${attrs}/>`);
          return null;
        }
        parts.push(`<${tag}${attrs}>`);
        return {
          id,
          children: Array.from(index.children.subarray(first, first + count)),
          next: 0,
          tag,
        };
      }
      case NodeKind.String: {
        const value = decodeStringContent(source.slice(start + 1, end - 1));
        if (fitsXml(value)) {
          parts.push(
            value === '' ? `<string${attrs}/>` : `<string${attrs}>${escapeText(value)}</string>`,
          );
        } else {
          escaped += 1;
          parts.push(
            `<string escaped="true"${attrs}>${escapeText(jsonEscapeForXml(value))}</string>`,
          );
        }
        return null;
      }
      case NodeKind.Number:
        parts.push(`<number${attrs}>${source.slice(start, end)}</number>`);
        return null;
      case NodeKind.True:
        parts.push(`<boolean${attrs}>true</boolean>`);
        return null;
      case NodeKind.False:
        parts.push(`<boolean${attrs}>false</boolean>`);
        return null;
      default:
        parts.push(`<null${attrs}/>`);
        return null;
    }
  };

  const stack: WriteFrame[] = [];
  const rootFrame = open(index.root, 0, false);
  if (rootFrame) {
    stack.push(rootFrame);
  }
  while (stack.length > 0) {
    const frame = stack[stack.length - 1];
    if (!frame) {
      break;
    }
    const level = stack.length;
    if (frame.next >= frame.children.length) {
      stack.pop();
      parts.push(pad(level - 1), `</${frame.tag}>`);
      continue;
    }
    const child = frame.children[frame.next] ?? 0;
    frame.next += 1;
    parts.push(pad(level));
    const opened = open(child, level, frame.tag === 'map');
    if (opened) {
      stack.push(opened);
    }
  }
  parts.push('\n');
  return { xml: parts.join(''), escaped };
}

/** How arbitrary XML becomes JSON. */
export type XmlMapping = 'xpath' | 'jsonml';

export interface XmlToJsonOptions extends XmlParseOptions {
  readonly mapping: XmlMapping;
  /** Spaces per level of the JSON output. */
  readonly indent: number;
  /** JsonML only: leave out text that is only white space. */
  readonly dropWhitespace?: boolean;
}

/** What the conversion could not represent in JSON. */
export interface XmlLosses {
  readonly comments: number;
  readonly processingInstructions: number;
  readonly doctype: boolean;
  /** JsonML: white space text left out. */
  readonly whitespaceTexts: number;
}

export type XmlConversionErrorCode =
  | XmlErrorCode
  | 'not-json-xml'
  | 'unknown-element'
  | 'unknown-attribute'
  | 'missing-key'
  | 'unexpected-key'
  | 'unexpected-text'
  | 'unexpected-child'
  | 'invalid-number'
  | 'invalid-boolean'
  | 'invalid-escape'
  | 'invalid-flag'
  | 'unbound-prefix';

export type XmlToJsonResult =
  | { readonly ok: true; readonly json: string; readonly losses: XmlLosses }
  | {
      readonly ok: false;
      readonly code: XmlConversionErrorCode;
      readonly offset: number;
      readonly name?: string;
    };

class ConversionError extends Error {
  readonly code: XmlConversionErrorCode;
  readonly offset: number;
  readonly detail: string | undefined;
  constructor(code: XmlConversionErrorCode, offset: number, detail?: string) {
    super(code);
    this.code = code;
    this.offset = offset;
    this.detail = detail;
  }
}

/** Converts an XML document to JSON text. Never throws. */
export function xmlToJson(source: string, options: XmlToJsonOptions): XmlToJsonResult {
  const parsed = parseXml(source, options);
  if (!parsed.ok) {
    return parsed;
  }
  const losses = {
    comments: parsed.prologComments,
    processingInstructions: parsed.prologInstructions,
    doctype: parsed.doctype,
    whitespaceTexts: 0,
  };
  try {
    const writer = new JsonWriter(options.indent);
    if (options.mapping === 'xpath') {
      writeXpath(parsed.root, new Map(), writer, losses, false);
    } else {
      writeJsonMl(parsed.root, writer, losses, options.dropWhitespace ?? true);
    }
    return { ok: true, json: writer.finish(), losses };
  } catch (error) {
    if (error instanceof ConversionError) {
      return error.detail === undefined
        ? { ok: false, code: error.code, offset: error.offset }
        : { ok: false, code: error.code, offset: error.offset, name: error.detail };
    }
    throw error;
  }
}

/** Builds indented JSON text value by value. */
class JsonWriter {
  private readonly parts: string[] = [];
  /** Per open container: whether it already has a member or item. */
  private readonly open: boolean[] = [];
  private readonly indent: number;

  constructor(indent: number) {
    this.indent = indent;
  }

  private pad(level: number): string {
    return this.indent > 0 ? `\n${' '.repeat(this.indent * level)}` : '';
  }

  /** Starts a value: writes the separator, the indentation, and the member name if any. */
  private begin(key: string | null): void {
    const level = this.open.length;
    if (level > 0) {
      const hasItems = this.open[level - 1] ?? false;
      this.parts.push(hasItems ? `,${this.pad(level)}` : this.pad(level));
      this.open[level - 1] = true;
    }
    if (key !== null) {
      this.parts.push(JSON.stringify(key), this.indent > 0 ? ': ' : ':');
    }
  }

  scalar(key: string | null, text: string): void {
    this.begin(key);
    this.parts.push(text);
  }

  start(key: string | null, bracket: '{' | '['): void {
    this.begin(key);
    this.parts.push(bracket);
    this.open.push(false);
  }

  end(bracket: '}' | ']'): void {
    const hadItems = this.open.pop() ?? false;
    this.parts.push(hadItems ? `${this.pad(this.open.length)}${bracket}` : bracket);
  }

  finish(): string {
    return `${this.parts.join('')}\n`;
  }
}

const JSON_NUMBER = /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?$/;
/** `xs:double` lexical forms other than INF and NaN. */
const XS_DOUBLE = /^[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?$/;

function textContent(element: XmlElement): string {
  let text = '';
  for (const child of element.children) {
    if (child.type === 'text') {
      text += child.value;
    } else if (child.type === 'element') {
      throw new ConversionError('unexpected-child', child.start, child.name);
    }
  }
  return text;
}

function parseFlag(value: string, offset: number, name: string): boolean {
  const trimmed = value.trim();
  if (trimmed === 'true' || trimmed === '1') {
    return true;
  }
  if (trimmed === 'false' || trimmed === '0') {
    return false;
  }
  throw new ConversionError('invalid-flag', offset, name);
}

/** Decodes JSON escapes in the escaped form; any other backslash use is an error. */
function unescapeJson(text: string, offset: number): string {
  if (!text.includes('\\')) {
    return text;
  }
  if (/\\(?!["\\/bfnrt]|u[0-9A-Fa-f]{4})/.test(text)) {
    throw new ConversionError('invalid-escape', offset);
  }
  return decodeStringContent(text);
}

/** Counts and skips comments and processing instructions, which JSON cannot represent. */
function countIgnored(
  child: XmlChild,
  losses: { comments: number; processingInstructions: number },
): child is XmlComment | XmlProcessingInstruction {
  if (child.type === 'comment') {
    losses.comments += 1;
    return true;
  }
  if (child.type === 'pi') {
    losses.processingInstructions += 1;
    return true;
  }
  return false;
}

function writeXpath(
  element: XmlElement,
  outer: NamespaceScope,
  writer: JsonWriter,
  losses: { comments: number; processingInstructions: number },
  inMap: boolean,
): void {
  const scope = enterNamespaces(outer, element);
  const uri = resolveNamespace(scope, element.name);
  if (uri === null) {
    throw new ConversionError('unbound-prefix', element.start, element.name);
  }
  const local = splitQName(element.name).local;
  if (uri !== FN_NAMESPACE) {
    throw new ConversionError(
      outer.size === 0 && !inMap ? 'not-json-xml' : 'unknown-element',
      element.start,
      element.name,
    );
  }
  let key: string | null = null;
  let escapedKey = false;
  let escaped = false;
  for (const attribute of element.attributes) {
    const name = attribute.name;
    if (name === 'xmlns' || name.startsWith('xmlns:') || name.includes(':')) {
      continue; // Declarations and attributes in other namespaces are ignored (§17.5.2).
    }
    if (name === 'key') {
      key = attribute.value;
    } else if (name === 'escaped-key') {
      escapedKey = parseFlag(attribute.value, element.start, name);
    } else if (name === 'escaped' && local === 'string') {
      escaped = parseFlag(attribute.value, element.start, name);
    } else {
      throw new ConversionError('unknown-attribute', element.start, name);
    }
  }
  if (inMap && key === null) {
    throw new ConversionError('missing-key', element.start, element.name);
  }
  if (!inMap && key !== null) {
    throw new ConversionError('unexpected-key', element.start, element.name);
  }
  const memberName = key === null ? null : escapedKey ? unescapeJson(key, element.start) : key;

  switch (local) {
    case 'map':
    case 'array': {
      writer.start(memberName, local === 'map' ? '{' : '[');
      for (const child of element.children) {
        if (countIgnored(child, losses)) {
          continue;
        }
        if (child.type === 'text') {
          if (child.value.trim() !== '') {
            throw new ConversionError('unexpected-text', child.start, element.name);
          }
          continue;
        }
        writeXpath(child, scope, writer, losses, local === 'map');
      }
      writer.end(local === 'map' ? '}' : ']');
      return;
    }
    case 'string': {
      const text = textContent(element);
      writer.scalar(memberName, JSON.stringify(escaped ? unescapeJson(text, element.start) : text));
      return;
    }
    case 'number': {
      const text = textContent(element).trim();
      if (JSON_NUMBER.test(text)) {
        writer.scalar(memberName, text);
        return;
      }
      const value = XS_DOUBLE.test(text) ? Number(text) : Number.NaN;
      if (!Number.isFinite(value)) {
        throw new ConversionError('invalid-number', element.start, text);
      }
      writer.scalar(memberName, String(value));
      return;
    }
    case 'boolean': {
      const text = textContent(element).trim();
      if (text === 'true' || text === '1') {
        writer.scalar(memberName, 'true');
      } else if (text === 'false' || text === '0') {
        writer.scalar(memberName, 'false');
      } else {
        throw new ConversionError('invalid-boolean', element.start, text);
      }
      return;
    }
    case 'null': {
      if (textContent(element).trim() !== '') {
        throw new ConversionError('unexpected-text', element.start, element.name);
      }
      writer.scalar(memberName, 'null');
      return;
    }
    default:
      throw new ConversionError('unknown-element', element.start, element.name);
  }
}

function writeJsonMl(
  element: XmlElement,
  writer: JsonWriter,
  losses: { comments: number; processingInstructions: number; whitespaceTexts: number },
  dropWhitespace: boolean,
): void {
  writer.start(null, '[');
  writer.scalar(null, JSON.stringify(element.name));
  if (element.attributes.length > 0) {
    writer.start(null, '{');
    for (const attribute of element.attributes) {
      writer.scalar(attribute.name, JSON.stringify(attribute.value));
    }
    writer.end('}');
  }
  // Adjacent text and CDATA sections become one string.
  let pending: string | null = null;
  const flush = () => {
    if (pending === null) {
      return;
    }
    if (dropWhitespace && pending.trim() === '') {
      losses.whitespaceTexts += 1;
    } else {
      writer.scalar(null, JSON.stringify(pending));
    }
    pending = null;
  };
  for (const child of element.children) {
    if (child.type === 'text') {
      pending = (pending ?? '') + child.value;
      continue;
    }
    if (countIgnored(child, losses)) {
      continue;
    }
    flush();
    if (child.type === 'element') {
      writeJsonMl(child, writer, losses, dropWhitespace);
    }
  }
  flush();
  writer.end(']');
}
