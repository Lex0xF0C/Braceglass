/**
 * JSON Pointer (RFC 6901) helpers. A pointer is the canonical address of a node across the editor,
 * tree, diagnostics, and diff views (AGENTS.md §5).
 */

/** Escapes one reference token: `~` becomes `~0` and `/` becomes `~1` (RFC 6901 §3). */
export function escapePointerToken(token: string): string {
  return token.replace(/~/g, '~0').replace(/\//g, '~1');
}

/**
 * Unescapes one reference token (RFC 6901 §4: `~1` first, then `~0`). Returns `null` when the
 * token contains a `~` that is not followed by `0` or `1`.
 */
export function unescapePointerToken(token: string): string | null {
  if (/~(?![01])/.test(token)) {
    return null;
  }
  return token.replace(/~1/g, '/').replace(/~0/g, '~');
}

/** Builds a pointer from unescaped tokens. Array indices are passed as numbers or digit strings. */
export function formatPointer(tokens: readonly (string | number)[]): string {
  return tokens.map((token) => `/${escapePointerToken(String(token))}`).join('');
}

export type ParsePointerResult =
  | { readonly ok: true; readonly tokens: readonly string[] }
  | { readonly ok: false; readonly reason: 'missing-leading-slash' | 'invalid-escape' };

/** Splits a pointer into unescaped tokens. The empty string is the whole document. */
export function parsePointer(pointer: string): ParsePointerResult {
  if (pointer === '') {
    return { ok: true, tokens: [] };
  }
  if (!pointer.startsWith('/')) {
    return { ok: false, reason: 'missing-leading-slash' };
  }
  const tokens: string[] = [];
  for (const raw of pointer.slice(1).split('/')) {
    const token = unescapePointerToken(raw);
    if (token === null) {
      return { ok: false, reason: 'invalid-escape' };
    }
    tokens.push(token);
  }
  return { ok: true, tokens };
}
