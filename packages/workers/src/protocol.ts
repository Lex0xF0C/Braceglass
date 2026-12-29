/**
 * Messages between the app and the document worker. The worker owns the source text and the parse
 * index; the app receives summaries, tree windows, and node locations only (plan: Architecture).
 */

import type {
  DetectedFormat,
  Diagnostic,
  DiagnosticCode,
  FormatHint,
  JsonPathErrorCode,
  JsonStats,
  NodeKind,
  ShapeSummary,
} from '@braceglass/core';

/** Document input: raw file bytes (transferred) or text from the editor. */
export type DocumentInput =
  | { readonly type: 'bytes'; readonly bytes: ArrayBuffer }
  | { readonly type: 'text'; readonly text: string };

export interface OpenTimings {
  readonly decodeMs: number;
  readonly parseMs: number;
  readonly statsMs: number;
}

export type OpenSummary =
  | {
      readonly ok: true;
      readonly format: DetectedFormat;
      readonly length: number;
      readonly lineCount: number;
      readonly hasBom: boolean;
      /** Bytes were not valid UTF-8; invalid sequences became U+FFFD. */
      readonly invalidUtf8: boolean;
      readonly diagnostics: readonly LocatedDiagnostic[];
      readonly diagnosticCounts: Readonly<Partial<Record<DiagnosticCode, number>>>;
      readonly stats: JsonStats;
      readonly nodeCount: number;
      /** Rows in the tree with the current expansion (the root starts expanded). */
      readonly visibleRows: number;
      readonly timings: OpenTimings;
    }
  | {
      readonly ok: false;
      readonly format: DetectedFormat;
      readonly length: number;
      readonly lineCount: number;
      readonly hasBom: boolean;
      readonly invalidUtf8: boolean;
      readonly diagnostics: readonly LocatedDiagnostic[];
      readonly diagnosticCounts: Readonly<Partial<Record<DiagnosticCode, number>>>;
      readonly timings: OpenTimings;
    };

/** A diagnostic with 1-based line and column of its start. */
export interface LocatedDiagnostic extends Diagnostic {
  readonly line: number;
  readonly column: number;
}

export interface PathStep {
  readonly id: number;
  /** Member name, or the array index as digits; empty for the root. */
  readonly label: string;
  readonly isIndex: boolean;
}

/** One visible row of the tree. */
export interface TreeRow {
  readonly id: number;
  /** Parent id, or -1 for the root. */
  readonly parent: number;
  /** 1-based nesting level (ARIA `aria-level`). */
  readonly level: number;
  readonly kind: NodeKind;
  /** Member name (decoded, shortened) for object members. */
  readonly key: string | null;
  /** Array index for array items. */
  readonly index: number | null;
  /** Raw scalar text (shortened); empty for containers. */
  readonly preview: string;
  readonly childCount: number;
  readonly expanded: boolean;
  /** 1-based position among siblings and sibling count (ARIA `aria-posinset` / `aria-setsize`). */
  readonly posInSet: number;
  readonly setSize: number;
}

export interface TreeWindow {
  readonly start: number;
  readonly rows: readonly TreeRow[];
  readonly visibleRows: number;
}

export interface NodeLocation {
  readonly id: number;
  readonly pointer: string;
  readonly jsonPath: string;
  /** Value range in the source. */
  readonly start: number;
  readonly end: number;
  /** Key range when the node is an object member. */
  readonly keyStart: number | null;
  /** Path from the root to this node (inclusive) for the breadcrumb; the root's label is empty. */
  readonly path: readonly PathStep[];
  /** Row of this node in the tree, after its ancestors were expanded by `reveal`. */
  readonly row: number;
  readonly visibleRows: number;
}

/** One JSONPath result with its location. */
export interface QueryHit {
  readonly id: number;
  readonly kind: NodeKind;
  readonly pointer: string;
  readonly jsonPath: string;
  readonly start: number;
  readonly end: number;
  readonly keyStart: number | null;
  readonly line: number;
  readonly column: number;
  /** Raw scalar text (shortened); empty for containers. */
  readonly preview: string;
  readonly childCount: number;
}

export type QueryOutcome =
  | {
      readonly ok: true;
      /** Number of results; only the first `hits.length` are listed. */
      readonly total: number;
      readonly hits: readonly QueryHit[];
      readonly ms: number;
    }
  | {
      readonly ok: false;
      readonly reason: 'invalid';
      readonly code: JsonPathErrorCode;
      readonly position: number;
    }
  | { readonly ok: false; readonly reason: 'budget' | 'no-document' };

export type WorkerRequest =
  | { readonly op: 'open'; readonly input: DocumentInput; readonly hint: FormatHint }
  | { readonly op: 'window'; readonly start: number; readonly count: number }
  | { readonly op: 'toggle'; readonly id: number; readonly expand: boolean }
  | { readonly op: 'locateOffset'; readonly offset: number; readonly reveal: boolean }
  | { readonly op: 'locateNode'; readonly id: number; readonly reveal: boolean }
  | { readonly op: 'locatePointer'; readonly pointer: string; readonly reveal: boolean }
  | { readonly op: 'serialize'; readonly indent: number; readonly sortKeys: boolean }
  | { readonly op: 'shape' }
  | { readonly op: 'query'; readonly text: string; readonly maxHits: number };

export type WorkerResult =
  | { readonly op: 'open'; readonly summary: OpenSummary }
  | { readonly op: 'window'; readonly window: TreeWindow }
  | { readonly op: 'toggle'; readonly visibleRows: number }
  | { readonly op: 'locate'; readonly location: NodeLocation | null }
  | { readonly op: 'serialize'; readonly text: string | null }
  | { readonly op: 'shape'; readonly shape: ShapeSummary | null }
  | { readonly op: 'query'; readonly outcome: QueryOutcome };

export interface WorkerEnvelope {
  readonly requestId: number;
  readonly request: WorkerRequest;
}

export type WorkerReply =
  | { readonly requestId: number; readonly ok: true; readonly result: WorkerResult }
  | { readonly requestId: number; readonly ok: false; readonly error: string };
