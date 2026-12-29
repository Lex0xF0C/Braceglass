/**
 * Structured diagnostics (AGENTS.md §5): every finding carries a severity, a stable code, a message
 * key with parameters, and a source range. Pointers are filled in after parsing so that the editor,
 * tree, and diagnostics list share one address.
 */

export type Severity = 'error' | 'warning' | 'info';

/** Half-open range of UTF-16 code unit offsets into the source text. */
export interface TextRange {
  readonly start: number;
  readonly end: number;
}

export type DiagnosticCode =
  // Syntax errors: parsing stops at the first one.
  | 'syntax.empty'
  | 'syntax.unexpected-token'
  | 'syntax.unexpected-end'
  | 'syntax.unterminated-string'
  | 'syntax.invalid-escape'
  | 'syntax.control-character'
  | 'syntax.invalid-number'
  | 'syntax.expected-colon'
  | 'syntax.expected-comma-or-close'
  | 'syntax.expected-key'
  | 'syntax.trailing-content'
  | 'syntax.unterminated-comment'
  | 'limit.depth'
  // Interoperability warnings (RFC 8259, RFC 7493 I-JSON). They never stop parsing.
  | 'strict.bom'
  | 'strict.comment'
  | 'strict.trailing-comma'
  | 'strict.duplicate-key'
  | 'strict.unsafe-integer'
  | 'strict.number-overflow'
  | 'strict.number-underflow'
  | 'strict.precision-loss'
  | 'strict.lone-surrogate'
  | 'strict.noncharacter'
  | 'strict.scalar-root';

export type DiagnosticParams = Readonly<Record<string, string | number>>;

export interface Diagnostic {
  readonly severity: Severity;
  readonly code: DiagnosticCode;
  /** Message key in `locales/*.json`: `diagnostic.<code>`. */
  readonly messageKey: string;
  readonly params: DiagnosticParams;
  readonly range: TextRange;
  /** JSON Pointer of the closest node, when the document could be indexed. */
  readonly pointer?: string;
}

export function makeDiagnostic(
  severity: Severity,
  code: DiagnosticCode,
  range: TextRange,
  params: DiagnosticParams = {},
): Diagnostic {
  return { severity, code, messageKey: `diagnostic.${code}`, params, range };
}

/** Every code with its severity, for documentation and exhaustive tests. */
export const DIAGNOSTIC_SEVERITY: Readonly<Record<DiagnosticCode, Severity>> = {
  'syntax.empty': 'error',
  'syntax.unexpected-token': 'error',
  'syntax.unexpected-end': 'error',
  'syntax.unterminated-string': 'error',
  'syntax.invalid-escape': 'error',
  'syntax.control-character': 'error',
  'syntax.invalid-number': 'error',
  'syntax.expected-colon': 'error',
  'syntax.expected-comma-or-close': 'error',
  'syntax.expected-key': 'error',
  'syntax.trailing-content': 'error',
  'syntax.unterminated-comment': 'error',
  'limit.depth': 'error',
  'strict.bom': 'warning',
  'strict.comment': 'warning',
  'strict.trailing-comma': 'warning',
  'strict.duplicate-key': 'warning',
  'strict.unsafe-integer': 'warning',
  'strict.number-overflow': 'warning',
  'strict.number-underflow': 'warning',
  'strict.precision-loss': 'warning',
  'strict.lone-surrogate': 'warning',
  'strict.noncharacter': 'warning',
  'strict.scalar-root': 'info',
};
