/**
 * Messages between the app and the document worker. The worker owns the source text and the parse
 * index; the app receives summaries, tree windows, and node locations only (plan: Architecture).
 */

import type {
  DetectedFormat,
  Diagnostic,
  DiffCounts,
  DiffChangeKind,
  DiagnosticCode,
  FormatHint,
  JsonPathErrorCode,
  JsonStats,
  NodeKind,
  ProfileMatch,
  ShapeSummary,
  SizeNode,
  TableCandidate,
  TableColumn,
  XmlConversionErrorCode,
  XmlLosses,
  XmlMapping,
} from '@braceglass/core';
import type { SchemaDraft, SchemaMap } from '@braceglass/schema';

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
      /** Recognized domain profile (CSAF, SARIF, CycloneDX, SPDX), or null. */
      readonly profile: ProfileMatch | null;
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

/** Documents above this length are not validated: the validator needs a full copy as data. */
export const MAX_VALIDATE_LENGTH = 48 * 1024 * 1024;

export interface SchemaFileInput {
  readonly name: string;
  readonly text: string;
}

export interface ValidateRequestOptions {
  readonly schemas: readonly SchemaFileInput[];
  /** Index of the main schema; the other files are reference targets. */
  readonly main: number;
  /** `auto` reads `$schema` and assumes 2020-12 without it. */
  readonly draft: SchemaDraft | 'auto';
  readonly assertFormat: boolean;
  readonly maxIssues: number;
}

/** A validation error with the location of its instance value. */
export interface LocatedIssue {
  readonly pointer: string;
  readonly keyword: string;
  readonly keywordLocation: string;
  /** The validator's message, in English. */
  readonly detail: string;
  /** Location of the value, or null when the pointer does not resolve. */
  readonly start: number | null;
  readonly end: number | null;
  readonly keyStart: number | null;
  readonly line: number | null;
  readonly column: number | null;
}

export type ValidationOutcome =
  | {
      readonly ok: true;
      readonly valid: boolean;
      readonly draft: SchemaDraft;
      /** How the draft was chosen: by the user, from `$schema`, approximated, or assumed. */
      readonly draftSource: 'chosen' | 'declared' | 'approximated' | 'assumed';
      /** `$schema` value when it was approximated or not recognized. */
      readonly declared: string | null;
      /** JSON Lines: number of records validated one by one; otherwise null. */
      readonly records: number | null;
      /** Specific issues (summaries of combining keywords left out); only the first are listed. */
      readonly total: number;
      readonly summaries: number;
      readonly issues: readonly LocatedIssue[];
      readonly unknownKeywords: readonly string[];
      readonly uncheckedFormats: readonly string[];
      readonly ms: number;
    }
  | { readonly ok: false; readonly reason: 'no-document' | 'too-large' }
  | {
      readonly ok: false;
      readonly reason: 'schema-syntax';
      readonly file: string;
      readonly line: number;
      readonly column: number;
      readonly messageKey: string;
      readonly params: Readonly<Record<string, string | number>>;
    }
  | {
      readonly ok: false;
      readonly reason: 'no-schema' | 'unresolved-ref' | 'duplicate-uri' | 'invalid-schema';
      readonly detail: string;
    };

/** Each document of a comparison is limited to this length. */
export const MAX_DIFF_LENGTH = 48 * 1024 * 1024;

export interface DiffRequestOptions {
  /** The document to compare with (the right side); the open document is the left side. */
  readonly text: string;
  readonly hint: FormatHint;
  /** Member name that identifies array items; empty matches items by position. */
  readonly arrayKey: string;
  readonly maxChanges: number;
}

/** One side of a change: where the value is and a short preview. */
export interface DiffSide {
  readonly pointer: string;
  readonly kind: NodeKind;
  /** Raw scalar text (shortened); empty for containers. */
  readonly preview: string;
  readonly childCount: number;
  readonly line: number;
  readonly column: number;
}

export interface LocatedChange {
  readonly kind: DiffChangeKind;
  /** JSON Patch path of the change. */
  readonly path: string;
  /** Left-document pointer to reveal for this change. */
  readonly anchor: string;
  readonly left: DiffSide | null;
  readonly right: DiffSide | null;
}

export type DiffOutcome =
  | {
      readonly ok: true;
      /** Number of changes; only the first `changes.length` are listed. */
      readonly total: number;
      readonly counts: DiffCounts;
      readonly changes: readonly LocatedChange[];
      readonly keyedArrays: number;
      readonly positionalFallbacks: number;
      readonly rightFormat: DetectedFormat;
      readonly ms: number;
    }
  | { readonly ok: false; readonly reason: 'no-document' | 'too-large' | 'budget' }
  | {
      readonly ok: false;
      readonly reason: 'right-syntax';
      readonly line: number;
      readonly column: number;
      readonly messageKey: string;
      readonly params: Readonly<Record<string, string | number>>;
    };

export interface TableRequestOptions {
  /** Pointer of the array, or of a node inside it (the nearest enclosing array is shown). */
  readonly pointer: string;
  readonly offset: number;
  readonly limit: number;
  readonly maxColumns: number;
}

export interface TableCellView {
  readonly kind: NodeKind;
  /** Decoded string or raw scalar text (shortened); empty for containers. */
  readonly text: string;
  readonly childCount: number;
}

export interface TableRowView {
  /** Position of the item in the array. */
  readonly index: number;
  readonly pointer: string;
  /** One entry per listed column; null when the item has no such member. */
  readonly cells: readonly (TableCellView | null)[];
  /** The item itself when it is not an object (value column). */
  readonly value: TableCellView | null;
}

export type TableOutcome =
  | {
      readonly ok: true;
      readonly pointer: string;
      readonly items: number;
      readonly objectItems: number;
      readonly columns: readonly TableColumn[];
      /** Columns left out of `columns` (all are in the CSV). */
      readonly otherColumns: number;
      readonly valueColumn: boolean;
      readonly offset: number;
      readonly rows: readonly TableRowView[];
    }
  | { readonly ok: false; readonly reason: 'no-document' | 'no-array' };

export interface TableCsvOptions {
  readonly pointer: string;
  readonly protectFormulas: boolean;
  readonly byteOrderMark: boolean;
  /** Header of the value column. */
  readonly valueHeader: string;
}

export interface TreemapRequestOptions {
  /** Pointer of the value shown as the whole area. */
  readonly pointer: string;
  readonly depth: number;
  readonly maxChildren: number;
  readonly maxNodes: number;
}

export type TreemapOutcome =
  | {
      readonly ok: true;
      readonly root: SizeNode;
      readonly ms: number;
    }
  | { readonly ok: false; readonly reason: 'no-document' | 'no-node' };

export type SchemaMapOutcome =
  | { readonly ok: true; readonly map: SchemaMap }
  | { readonly ok: false; readonly reason: 'no-schema' }
  | {
      readonly ok: false;
      readonly reason: 'schema-syntax';
      readonly file: string;
      readonly line: number;
      readonly column: number;
      readonly messageKey: string;
      readonly params: Readonly<Record<string, string | number>>;
    }
  | { readonly ok: false; readonly reason: 'invalid-schema'; readonly detail: string };

/** XML input and JSON documents converted to XML are limited to this length. */
export const MAX_XML_LENGTH = 32 * 1024 * 1024;

export type ToXmlOutcome =
  | {
      readonly ok: true;
      readonly xml: string;
      /** Strings or keys written in escaped form. */
      readonly escaped: number;
      /** JSON Lines records were written as the items of an array. */
      readonly records: boolean;
    }
  | { readonly ok: false; readonly reason: 'no-document' | 'too-large' };

export interface FromXmlRequestOptions {
  readonly input: DocumentInput;
  readonly mapping: XmlMapping;
  readonly indent: number;
  /** JsonML: leave out text that is only white space. */
  readonly dropWhitespace: boolean;
}

export type FromXmlOutcome =
  | {
      readonly ok: true;
      readonly json: string;
      readonly losses: XmlLosses;
      /** Character encoding the XML was read with (WHATWG label). */
      readonly encoding: string;
    }
  | {
      readonly ok: false;
      readonly reason: 'xml';
      readonly code: XmlConversionErrorCode;
      readonly line: number;
      readonly column: number;
      readonly name: string | null;
    }
  | { readonly ok: false; readonly reason: 'too-large' }
  | { readonly ok: false; readonly reason: 'encoding'; readonly encoding: string };

export type WorkerRequest =
  | { readonly op: 'open'; readonly input: DocumentInput; readonly hint: FormatHint }
  | { readonly op: 'window'; readonly start: number; readonly count: number }
  | { readonly op: 'toggle'; readonly id: number; readonly expand: boolean }
  | { readonly op: 'locateOffset'; readonly offset: number; readonly reveal: boolean }
  | { readonly op: 'locateNode'; readonly id: number; readonly reveal: boolean }
  | { readonly op: 'locatePointer'; readonly pointer: string; readonly reveal: boolean }
  | { readonly op: 'serialize'; readonly indent: number; readonly sortKeys: boolean }
  | { readonly op: 'shape' }
  | { readonly op: 'query'; readonly text: string; readonly maxHits: number }
  | { readonly op: 'validate'; readonly options: ValidateRequestOptions }
  | { readonly op: 'diff'; readonly options: DiffRequestOptions }
  | { readonly op: 'diffPatch' }
  | { readonly op: 'tableCandidates' }
  | { readonly op: 'table'; readonly options: TableRequestOptions }
  | { readonly op: 'tableCsv'; readonly options: TableCsvOptions }
  | { readonly op: 'treemap'; readonly options: TreemapRequestOptions }
  | { readonly op: 'schemaMap'; readonly schemas: readonly SchemaFileInput[] }
  | { readonly op: 'toXml'; readonly indent: number }
  | { readonly op: 'fromXml'; readonly options: FromXmlRequestOptions };

export type WorkerResult =
  | { readonly op: 'open'; readonly summary: OpenSummary }
  | { readonly op: 'window'; readonly window: TreeWindow }
  | { readonly op: 'toggle'; readonly visibleRows: number }
  | { readonly op: 'locate'; readonly location: NodeLocation | null }
  | { readonly op: 'serialize'; readonly text: string | null }
  | { readonly op: 'shape'; readonly shape: ShapeSummary | null }
  | { readonly op: 'query'; readonly outcome: QueryOutcome }
  | { readonly op: 'validate'; readonly outcome: ValidationOutcome }
  | { readonly op: 'diff'; readonly outcome: DiffOutcome }
  | { readonly op: 'diffPatch'; readonly text: string | null }
  | { readonly op: 'tableCandidates'; readonly candidates: readonly TableCandidate[] | null }
  | { readonly op: 'table'; readonly outcome: TableOutcome }
  | { readonly op: 'tableCsv'; readonly text: string | null }
  | { readonly op: 'treemap'; readonly outcome: TreemapOutcome }
  | { readonly op: 'schemaMap'; readonly outcome: SchemaMapOutcome }
  | { readonly op: 'toXml'; readonly outcome: ToXmlOutcome }
  | { readonly op: 'fromXml'; readonly outcome: FromXmlOutcome };

export interface WorkerEnvelope {
  readonly requestId: number;
  readonly request: WorkerRequest;
}

export type WorkerReply =
  | { readonly requestId: number; readonly ok: true; readonly result: WorkerResult }
  | { readonly requestId: number; readonly ok: false; readonly error: string };
