/**
 * Normalized JSONPath output (RFC 9535 §2.7). Only formatting lives here; query evaluation comes
 * with the JSONPath feature in M2.
 */

export type PathSegment =
  | { readonly type: 'name'; readonly name: string }
  | { readonly type: 'index'; readonly index: number };

/** Escapes a member name for a single-quoted normalized path segment (RFC 9535 §2.7). */
export function escapeNormalizedName(name: string): string {
  let out = '';
  for (let i = 0; i < name.length; i += 1) {
    const c = name.charCodeAt(i);
    const ch = name[i] ?? '';
    if (ch === "'") {
      out += "\\'";
    } else if (ch === '\\') {
      out += '\\\\';
    } else if (c === 0x08) {
      out += '\\b';
    } else if (c === 0x0c) {
      out += '\\f';
    } else if (c === 0x0a) {
      out += '\\n';
    } else if (c === 0x0d) {
      out += '\\r';
    } else if (c === 0x09) {
      out += '\\t';
    } else if (c < 0x20) {
      // RFC 9535 §2.7: other control characters as \u00 followed by two lowercase hex digits.
      out += `\\u00${c.toString(16).padStart(2, '0')}`;
    } else {
      out += ch;
    }
  }
  return out;
}

/** Formats segments as a normalized path, for example `$['store']['book'][0]`. */
export function formatNormalizedPath(segments: readonly PathSegment[]): string {
  let out = '$';
  for (const segment of segments) {
    out +=
      segment.type === 'index' ? `[${segment.index}]` : `['${escapeNormalizedName(segment.name)}']`;
  }
  return out;
}
