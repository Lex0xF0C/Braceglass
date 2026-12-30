/**
 * Document engine: owns the source text, the parse index, and the tree expansion state. It runs in
 * the document worker, and is plain TypeScript so that it can be unit tested without a browser.
 */

import {
  NO_KEY,
  NodeKind,
  analyzeJson,
  computeLineStarts,
  computeShape,
  evaluateJsonPath,
  computeStats,
  detectProfile,
  diffJson,
  formatJsonPatch,
  indexInParent,
  isContainer,
  keyOf,
  nodeAtOffset,
  nodeDepth,
  nodeJsonPath,
  nodePointer,
  offsetToLineColumn,
  parseJsonPath,
  resolvePointer,
  scalarPreview,
  serializeJson,
  sizeTree,
  cellText,
  tableArrayFor,
  tableCandidates,
  tableCsv,
  tableLayout,
  tableRows,
  type Diagnostic,
  type FormatHint,
  toJsValue,
  type DetectedFormat,
  type DiffChange,
  type JsonIndex,
  type ShapeSummary,
  type TableCandidate,
  type TableLayout,
  jsonToXml,
  xmlToJson,
} from '@braceglass/core';
import {
  detectDraft,
  schemaCoverage,
  splitSummaryIssues,
  prepareValidator,
  readSchemas,
  type LoadedSchema,
  type SchemaDraft,
  type ValidationIssue,
} from '@braceglass/schema';
import type {
  DiffOutcome,
  DiffRequestOptions,
  DiffSide,
  DocumentInput,
  FromXmlOutcome,
  FromXmlRequestOptions,
  LocatedDiagnostic,
  NodeLocation,
  OpenSummary,
  PathStep,
  QueryHit,
  QueryOutcome,
  LocatedIssue,
  SchemaFileInput,
  SchemaMapOutcome,
  TableCellView,
  TableCsvOptions,
  TableOutcome,
  TableRequestOptions,
  ToXmlOutcome,
  TreemapOutcome,
  TreemapRequestOptions,
  ValidateRequestOptions,
  ValidationOutcome,
  TreeRow,
  TreeWindow,
} from './protocol';
import { MAX_DIFF_LENGTH, MAX_VALIDATE_LENGTH, MAX_XML_LENGTH } from './protocol';
import { decodeXml } from './xmlDecode';

const MAX_LABEL = 200;
const MAX_RESTORED_EXPANSIONS = 500;

function now(): number {
  return globalThis.performance ? globalThis.performance.now() : Date.now();
}

/** Decodes UTF-8 bytes, keeping a BOM so that the parser can report it. */
export function decodeUtf8(bytes: ArrayBuffer): { text: string; invalidUtf8: boolean } {
  try {
    return {
      text: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes),
      invalidUtf8: false,
    };
  } catch {
    return {
      text: new TextDecoder('utf-8', { fatal: false, ignoreBOM: true }).decode(bytes),
      invalidUtf8: true,
    };
  }
}

function shorten(text: string): string {
  return text.length > MAX_LABEL ? `${text.slice(0, MAX_LABEL - 1)}…` : text;
}

export class DocumentEngine {
  private source = '';
  private index: JsonIndex | null = null;
  private lineStarts: Uint32Array = new Uint32Array([0]);
  private readonly expanded = new Set<number>();
  /** Prefix sums of the children's visible row counts, for expanded containers. */
  private readonly prefix = new Map<number, Uint32Array>();
  /** Shape summary of the current document, computed on first request. */
  private shapeCache: ShapeSummary | null = null;
  private format: DetectedFormat = 'json';
  /** Table layouts by array id, for paging without recomputing the columns. */
  private readonly layouts = new Map<number, TableLayout>();
  /** Last comparison, kept for the JSON Patch export. */
  private comparison: {
    readonly right: JsonIndex;
    readonly source: string;
    readonly changes: readonly DiffChange[];
  } | null = null;

  open(input: DocumentInput, hint: FormatHint): OpenSummary {
    const t0 = now();
    let invalidUtf8 = false;
    let text: string;
    if (input.type === 'bytes') {
      const decoded = decodeUtf8(input.bytes);
      text = decoded.text;
      invalidUtf8 = decoded.invalidUtf8;
    } else {
      text = input.text;
    }
    const t1 = now();
    const previousPointers = this.expandedPointers();
    const result = analyzeJson(text, { format: hint });
    const t2 = now();
    this.source = text;
    this.lineStarts = computeLineStarts(text);
    this.expanded.clear();
    this.prefix.clear();
    this.shapeCache = null;
    this.comparison = null;
    this.layouts.clear();
    this.format = result.format;
    const locate = (diagnostics: readonly Diagnostic[]): LocatedDiagnostic[] =>
      diagnostics.map((d) => ({ ...d, ...offsetToLineColumn(this.lineStarts, d.range.start) }));
    const base = {
      format: result.format,
      length: text.length,
      lineCount: this.lineStarts.length,
      hasBom: result.hasBom,
      invalidUtf8,
      diagnostics: locate(result.diagnostics),
      diagnosticCounts: result.diagnosticCounts,
    };
    if (!result.ok) {
      this.index = null;
      return {
        ...base,
        ok: false,
        timings: { decodeMs: t1 - t0, parseMs: t2 - t1, statsMs: 0 },
      };
    }
    const index = result.index;
    this.index = index;
    const stats = computeStats(index, text);
    const profile = detectProfile(index, text);
    const t3 = now();
    this.expand(index.root);
    for (const pointer of previousPointers) {
      const id = resolvePointer(index, text, pointer);
      if (id !== null) {
        this.expand(id);
      }
    }
    return {
      ...base,
      ok: true,
      stats,
      profile,
      nodeCount: index.count,
      visibleRows: this.visibleSize(index.root),
      timings: { decodeMs: t1 - t0, parseMs: t2 - t1, statsMs: t3 - t2 },
    };
  }

  get hasIndex(): boolean {
    return this.index !== null;
  }

  private expandedPointers(): string[] {
    const index = this.index;
    if (!index) {
      return [];
    }
    return [...this.expanded]
      .filter((id) => id !== index.root)
      .slice(0, MAX_RESTORED_EXPANSIONS)
      .map((id) => nodePointer(index, this.source, id));
  }

  private expand(id: number): void {
    const index = this.index;
    if (!index || !isContainer(index, id) || (index.childCount[id] ?? 0) === 0) {
      return;
    }
    this.expanded.add(id);
    this.invalidate(id);
  }

  /** Drops cached prefix sums of `id` and its ancestors, whose row counts change. */
  private invalidate(id: number): void {
    const index = this.index;
    let current = id;
    while (index && current >= 0) {
      this.prefix.delete(current);
      current = index.parent[current] ?? -1;
    }
  }

  private visibleSize(id: number): number {
    if (!this.expanded.has(id)) {
      return 1;
    }
    const sums = this.prefixOf(id);
    return 1 + (sums[sums.length - 1] ?? 0);
  }

  private prefixOf(id: number): Uint32Array {
    const cached = this.prefix.get(id);
    if (cached) {
      return cached;
    }
    const index = this.index;
    const count = index ? (index.childCount[id] ?? 0) : 0;
    const first = index ? (index.childStart[id] ?? 0) : 0;
    const sums = new Uint32Array(count + 1);
    for (let k = 0; k < count; k += 1) {
      const child = index?.children[first + k] ?? 0;
      sums[k + 1] = (sums[k] ?? 0) + this.visibleSize(child);
    }
    this.prefix.set(id, sums);
    return sums;
  }

  toggle(id: number, expand: boolean): number {
    const index = this.index;
    if (!index) {
      return 0;
    }
    if (expand) {
      this.expand(id);
    } else if (this.expanded.delete(id)) {
      this.invalidate(id);
    }
    return this.visibleSize(index.root);
  }

  /** Node shown at visible row `position` (0 is the root), or -1. */
  private nodeAtRow(position: number): number {
    const index = this.index;
    if (!index || position < 0 || position >= this.visibleSize(index.root)) {
      return -1;
    }
    let node = index.root;
    let remaining = position;
    while (remaining > 0) {
      remaining -= 1;
      const sums = this.prefixOf(node);
      // Last child k with sums[k] <= remaining.
      let lo = 0;
      let hi = sums.length - 2;
      while (lo < hi) {
        const mid = (lo + hi + 1) >>> 1;
        if ((sums[mid] ?? 0) <= remaining) {
          lo = mid;
        } else {
          hi = mid - 1;
        }
      }
      const child = index.children[(index.childStart[node] ?? 0) + lo] ?? 0;
      remaining -= sums[lo] ?? 0;
      node = child;
    }
    return node;
  }

  /** Visible row of `id`; its ancestors must be expanded. */
  private rowOf(id: number): number {
    const index = this.index;
    if (!index) {
      return -1;
    }
    let row = 0;
    let current = id;
    while ((index.parent[current] ?? -1) >= 0) {
      const parent = index.parent[current] ?? -1;
      row += 1 + (this.prefixOf(parent)[indexInParent(index, current)] ?? 0);
      current = parent;
    }
    return row;
  }

  private row(id: number): TreeRow {
    const index = this.index as JsonIndex;
    const parent = index.parent[id] ?? -1;
    const kind = (index.kind[id] ?? NodeKind.Null) as NodeKind;
    const position = indexInParent(index, id);
    const key = keyOf(index, this.source, id);
    return {
      id,
      parent,
      level: nodeDepth(index, id) + 1,
      kind,
      key: key === null ? null : shorten(key),
      index: parent >= 0 && index.kind[parent] === NodeKind.Array ? position : null,
      preview: isContainer(index, id) ? '' : scalarPreview(index, this.source, id, MAX_LABEL),
      childCount: isContainer(index, id) ? (index.childCount[id] ?? 0) : 0,
      expanded: this.expanded.has(id),
      posInSet: parent >= 0 ? position + 1 : 1,
      setSize: parent >= 0 ? (index.childCount[parent] ?? 1) : 1,
    };
  }

  window(start: number, count: number): TreeWindow {
    const index = this.index;
    if (!index) {
      return { start: 0, rows: [], visibleRows: 0 };
    }
    const total = this.visibleSize(index.root);
    const from = Math.max(0, Math.min(start, total));
    const to = Math.min(total, from + Math.max(0, count));
    const rows: TreeRow[] = [];
    for (let position = from; position < to; position += 1) {
      rows.push(this.row(this.nodeAtRow(position)));
    }
    return { start: from, rows, visibleRows: total };
  }

  private location(id: number, reveal: boolean): NodeLocation | null {
    const index = this.index;
    if (!index || id < 0 || id >= index.count) {
      return null;
    }
    const chain: number[] = [];
    for (let current = id; current >= 0; current = index.parent[current] ?? -1) {
      chain.push(current);
    }
    chain.reverse();
    if (reveal) {
      for (const ancestor of chain.slice(0, -1)) {
        if (!this.expanded.has(ancestor)) {
          this.expand(ancestor);
        }
      }
    }
    const path: PathStep[] = chain.map((node) => {
      const parent = index.parent[node] ?? -1;
      if (parent < 0) {
        return { id: node, label: '', isIndex: false };
      }
      if (index.kind[parent] === NodeKind.Array) {
        return { id: node, label: String(indexInParent(index, node)), isIndex: true };
      }
      return { id: node, label: shorten(keyOf(index, this.source, node) ?? ''), isIndex: false };
    });
    const ks = index.keyStart[id] ?? NO_KEY;
    const visible = chain.slice(0, -1).every((ancestor) => this.expanded.has(ancestor));
    return {
      id,
      pointer: nodePointer(index, this.source, id),
      jsonPath: nodeJsonPath(index, this.source, id),
      start: index.start[id] ?? 0,
      end: index.end[id] ?? 0,
      keyStart: ks === NO_KEY ? null : ks,
      path,
      row: visible ? this.rowOf(id) : -1,
      visibleRows: this.visibleSize(index.root),
    };
  }

  locateOffset(offset: number, reveal: boolean): NodeLocation | null {
    return this.index ? this.location(nodeAtOffset(this.index, offset), reveal) : null;
  }

  locateNode(id: number, reveal: boolean): NodeLocation | null {
    return this.location(id, reveal);
  }

  locatePointer(pointer: string, reveal: boolean): NodeLocation | null {
    if (!this.index) {
      return null;
    }
    const id = resolvePointer(this.index, this.source, pointer);
    return id === null ? null : this.location(id, reveal);
  }

  /** Shape summary of the current document; computed lazily because most sessions never ask. */
  shape(): ShapeSummary | null {
    if (!this.index) {
      return null;
    }
    this.shapeCache ??= computeShape(this.index, this.source);
    return this.shapeCache;
  }

  /** Runs a JSONPath query (RFC 9535) and lists the first `maxHits` results with locations. */
  query(text: string, maxHits: number): QueryOutcome {
    const index = this.index;
    if (!index) {
      return { ok: false, reason: 'no-document' };
    }
    const parsed = parseJsonPath(text);
    if (!parsed.ok) {
      return { ok: false, reason: 'invalid', ...parsed.error };
    }
    const t0 = now();
    const result = evaluateJsonPath(index, this.source, parsed.query);
    if (!result.ok) {
      return { ok: false, reason: 'budget' };
    }
    const hits: QueryHit[] = result.nodes.slice(0, Math.max(0, maxHits)).map((id) => {
      const ks = index.keyStart[id] ?? NO_KEY;
      const start = index.start[id] ?? 0;
      const container = isContainer(index, id);
      return {
        id,
        kind: (index.kind[id] ?? NodeKind.Null) as NodeKind,
        pointer: nodePointer(index, this.source, id),
        jsonPath: nodeJsonPath(index, this.source, id),
        start,
        end: index.end[id] ?? start,
        keyStart: ks === NO_KEY ? null : ks,
        ...offsetToLineColumn(this.lineStarts, start),
        preview: container ? '' : scalarPreview(index, this.source, id, MAX_LABEL),
        childCount: container ? (index.childCount[id] ?? 0) : 0,
      };
    });
    return { ok: true, total: result.nodes.length, hits, ms: now() - t0 };
  }

  /** Validates the document against the loaded schema files (JSON Lines: record by record). */
  validate(options: ValidateRequestOptions): ValidationOutcome {
    const index = this.index;
    if (!index) {
      return { ok: false, reason: 'no-document' };
    }
    if (this.source.length > MAX_VALIDATE_LENGTH) {
      return { ok: false, reason: 'too-large' };
    }
    const t0 = now();
    const files = loadSchemaFiles(options.schemas);
    if (!files.ok) {
      return files;
    }
    const loaded = files.loaded;
    const main = loaded[options.main];
    if (!main) {
      return { ok: false, reason: 'no-schema', detail: '' };
    }
    let draft: SchemaDraft;
    let draftSource: 'chosen' | 'declared' | 'approximated' | 'assumed';
    let declared: string | null = null;
    if (options.draft === 'auto') {
      const detected = detectDraft(main.value);
      if (detected.kind === 'declared') {
        draft = detected.draft;
        draftSource = 'declared';
      } else if (detected.kind === 'approximated') {
        draft = detected.draft;
        draftSource = 'approximated';
        declared = detected.declared;
      } else {
        draft = '2020-12';
        draftSource = 'assumed';
        declared = detected.kind === 'unknown' ? detected.declared : null;
      }
    } else {
      draft = options.draft;
      draftSource = 'chosen';
    }
    // Coverage first: validation without format assertion empties the shared format table.
    const coverage = schemaCoverage(loaded.map((schema) => schema.value));
    const jsonl = this.format === 'jsonl';
    const records = jsonl ? childIdsOf(index, index.root) : [index.root];
    const prepared = prepareValidator(loaded, {
      draft,
      assertFormat: options.assertFormat,
      main: options.main,
    });
    if (!prepared.ok) {
      return { ok: false, reason: prepared.reason, detail: prepared.detail };
    }
    const issues: ValidationIssue[] = [];
    let valid = true;
    for (let position = 0; position < records.length; position += 1) {
      const record = records[position] ?? index.root;
      const result = prepared.run(toJsValue(index, this.source, record));
      if (!result.ok) {
        return { ok: false, reason: result.reason, detail: result.detail };
      }
      valid &&= result.valid;
      const prefix = jsonl ? `/${position}` : '';
      for (const issue of result.issues) {
        issues.push({ ...issue, pointer: `${prefix}${issue.pointer}` });
      }
    }
    const { specific, summaries } = splitSummaryIssues(issues);
    const located: LocatedIssue[] = specific
      .slice(0, Math.max(0, options.maxIssues))
      .map((issue) => {
        const id = resolvePointer(index, this.source, issue.pointer);
        if (id === null) {
          return { ...issue, start: null, end: null, keyStart: null, line: null, column: null };
        }
        const start = index.start[id] ?? 0;
        const ks = index.keyStart[id] ?? NO_KEY;
        return {
          ...issue,
          start,
          end: index.end[id] ?? start,
          keyStart: ks === NO_KEY ? null : ks,
          ...offsetToLineColumn(this.lineStarts, ks === NO_KEY ? start : ks),
        };
      });
    return {
      ok: true,
      valid,
      draft,
      draftSource,
      declared,
      records: jsonl ? records.length : null,
      total: specific.length,
      summaries,
      issues: located,
      unknownKeywords: coverage.unknownKeywords,
      uncheckedFormats: coverage.uncheckedFormats,
      ms: now() - t0,
    };
  }

  /** Compares the open document (left) with `options.text` (right) by JSON Pointer. */
  diff(options: DiffRequestOptions): DiffOutcome {
    const index = this.index;
    this.comparison = null;
    if (!index) {
      return { ok: false, reason: 'no-document' };
    }
    if (this.source.length > MAX_DIFF_LENGTH || options.text.length > MAX_DIFF_LENGTH) {
      return { ok: false, reason: 'too-large' };
    }
    const t0 = now();
    const other = analyzeJson(options.text, { format: options.hint });
    if (!other.ok) {
      const error = other.diagnostics.find((d) => d.severity === 'error') ?? other.diagnostics[0];
      return {
        ok: false,
        reason: 'right-syntax',
        ...offsetToLineColumn(computeLineStarts(options.text), error?.range.start ?? 0),
        messageKey: error?.messageKey ?? 'diagnostic.syntax.unexpected-end',
        params: error?.params ?? {},
      };
    }
    const result = diffJson(index, this.source, other.index, options.text, {
      arrayKey: options.arrayKey,
    });
    if (!result.ok) {
      return { ok: false, reason: 'budget' };
    }
    this.comparison = { right: other.index, source: options.text, changes: result.changes };
    const rightLines = computeLineStarts(options.text);
    const side = (
      sideIndex: JsonIndex,
      source: string,
      lines: Uint32Array,
      id: number,
      pointer: string | null,
    ): DiffSide | null => {
      if (id < 0 || pointer === null) {
        return null;
      }
      const container = isContainer(sideIndex, id);
      const ks = sideIndex.keyStart[id] ?? NO_KEY;
      return {
        pointer,
        kind: (sideIndex.kind[id] ?? NodeKind.Null) as NodeKind,
        preview: container ? '' : scalarPreview(sideIndex, source, id, MAX_LABEL),
        childCount: container ? (sideIndex.childCount[id] ?? 0) : 0,
        ...offsetToLineColumn(lines, ks === NO_KEY ? (sideIndex.start[id] ?? 0) : ks),
      };
    };
    const changes = result.changes.slice(0, Math.max(0, options.maxChanges)).map((change) => ({
      kind: change.kind,
      path: change.path,
      anchor: change.leftAnchor,
      left: side(index, this.source, this.lineStarts, change.leftId, change.leftPointer),
      right: side(other.index, options.text, rightLines, change.rightId, change.rightPointer),
    }));
    return {
      ok: true,
      total: result.changes.length,
      counts: result.counts,
      changes,
      keyedArrays: result.keyedArrays,
      positionalFallbacks: result.positionalFallbacks,
      rightFormat: other.format,
      ms: now() - t0,
    };
  }

  /** JSON Patch of the last comparison. */
  diffPatch(): string | null {
    const comparison = this.comparison;
    return comparison
      ? formatJsonPatch(comparison.changes, comparison.right, comparison.source)
      : null;
  }

  tableCandidates(): readonly TableCandidate[] | null {
    return this.index ? tableCandidates(this.index, this.source) : null;
  }

  private layoutFor(pointer: string): TableLayout | null {
    const index = this.index;
    if (!index) {
      return null;
    }
    const node = resolvePointer(index, this.source, pointer);
    const id = node === null ? -1 : tableArrayFor(index, node);
    if (id < 0) {
      return null;
    }
    let layout = this.layouts.get(id);
    if (!layout) {
      layout = tableLayout(index, this.source, id);
      this.layouts.set(id, layout);
    }
    return layout;
  }

  private cellView(id: number): TableCellView {
    const index = this.index as JsonIndex;
    const kind = (index.kind[id] ?? NodeKind.Null) as NodeKind;
    const container = isContainer(index, id);
    return {
      kind,
      text: container ? '' : shorten(cellText(index, this.source, id)),
      childCount: container ? (index.childCount[id] ?? 0) : 0,
    };
  }

  /** One page of the table view of the array at (or around) `options.pointer`. */
  table(options: TableRequestOptions): TableOutcome {
    const index = this.index;
    if (!index) {
      return { ok: false, reason: 'no-document' };
    }
    const layout = this.layoutFor(options.pointer);
    if (!layout) {
      return { ok: false, reason: 'no-array' };
    }
    const columns = layout.columns.slice(0, Math.max(0, options.maxColumns));
    const offset = Math.max(0, Math.min(options.offset, Math.max(0, layout.items - 1)));
    const pointer = nodePointer(index, this.source, layout.id);
    const rows = tableRows(index, this.source, layout, columns, offset, options.limit).map(
      (row, position) => ({
        index: offset + position,
        pointer: `${pointer}/${offset + position}`,
        cells: row.cells.map((cell) => (cell < 0 ? null : this.cellView(cell))),
        value: index.kind[row.item] === NodeKind.Object ? null : this.cellView(row.item),
      }),
    );
    return {
      ok: true,
      pointer,
      items: layout.items,
      objectItems: layout.objectItems,
      columns,
      otherColumns: layout.columns.length - columns.length,
      valueColumn: layout.valueColumn,
      offset,
      rows,
    };
  }

  /** The whole table of the array at (or around) `options.pointer` as CSV. */
  tableCsv(options: TableCsvOptions): string | null {
    const index = this.index;
    const layout = this.layoutFor(options.pointer);
    if (!index || !layout) {
      return null;
    }
    return tableCsv(index, this.source, layout, options.valueHeader, {
      protectFormulas: options.protectFormulas,
      byteOrderMark: options.byteOrderMark,
    });
  }

  /** Subtree sizes (UTF-8 bytes) below the value at `options.pointer`. */
  treemap(options: TreemapRequestOptions): TreemapOutcome {
    const index = this.index;
    if (!index) {
      return { ok: false, reason: 'no-document' };
    }
    const found = resolvePointer(index, this.source, options.pointer);
    if (found === null) {
      return { ok: false, reason: 'no-node' };
    }
    // A scalar has nothing to divide: show the container it is in.
    const parent = index.parent[found] ?? -1;
    const id = isContainer(index, found) || parent < 0 ? found : parent;
    const t0 = now();
    const root = sizeTree(index, this.source, id, {
      depth: options.depth,
      maxChildren: options.maxChildren,
      maxNodes: options.maxNodes,
    });
    return { ok: true, root, ms: now() - t0 };
  }

  /** Reads schema files into a reference graph; independent of the open document. */
  schemaMap(schemas: readonly SchemaFileInput[]): SchemaMapOutcome {
    if (schemas.length === 0) {
      return { ok: false, reason: 'no-schema' };
    }
    const files = loadSchemaFiles(schemas);
    return files.ok ? { ok: true, map: readSchemas(files.loaded) } : files;
  }

  serialize(indent: number, sortKeys: boolean): string | null {
    return this.index ? serializeJson(this.index, this.source, { indent, sortKeys }) : null;
  }

  /** The open document as the XML representation of JSON (XPath Functions 3.1 §17.5). */
  toXml(indent: number): ToXmlOutcome {
    const index = this.index;
    if (!index) {
      return { ok: false, reason: 'no-document' };
    }
    if (this.source.length > MAX_XML_LENGTH) {
      return { ok: false, reason: 'too-large' };
    }
    const result = jsonToXml(index, this.source, { indent });
    return { ok: true, xml: result.xml, escaped: result.escaped, records: index.synthetic };
  }

  /** Converts XML to JSON text without touching the open document. */
  fromXml(options: FromXmlRequestOptions): FromXmlOutcome {
    const input = options.input;
    let text: string;
    let encoding = 'utf-8';
    if (input.type === 'bytes') {
      if (input.bytes.byteLength > MAX_XML_LENGTH) {
        return { ok: false, reason: 'too-large' };
      }
      const decoded = decodeXml(input.bytes);
      if (!decoded.ok) {
        return { ok: false, reason: 'encoding', encoding: decoded.encoding };
      }
      text = decoded.text;
      encoding = decoded.encoding;
    } else {
      if (input.text.length > MAX_XML_LENGTH) {
        return { ok: false, reason: 'too-large' };
      }
      text = input.text;
    }
    const result = xmlToJson(text, {
      mapping: options.mapping,
      indent: options.indent,
      dropWhitespace: options.dropWhitespace,
    });
    if (!result.ok) {
      const at = offsetToLineColumn(computeLineStarts(text), result.offset);
      return { ok: false, reason: 'xml', code: result.code, ...at, name: result.name ?? null };
    }
    return { ok: true, json: result.json, losses: result.losses, encoding };
  }
}

/** Parses schema files to plain values, or reports the first syntax error. */
function loadSchemaFiles(
  schemas: readonly SchemaFileInput[],
):
  | { readonly ok: true; readonly loaded: LoadedSchema[] }
  | Extract<SchemaMapOutcome, { reason: 'schema-syntax' | 'invalid-schema' }> {
  const loaded: LoadedSchema[] = [];
  for (const file of schemas) {
    const parsed = analyzeJson(file.text, { format: 'auto' });
    if (!parsed.ok) {
      const error = parsed.diagnostics.find((d) => d.severity === 'error') ?? parsed.diagnostics[0];
      const at = offsetToLineColumn(computeLineStarts(file.text), error?.range.start ?? 0);
      return {
        ok: false,
        reason: 'schema-syntax',
        file: file.name,
        ...at,
        messageKey: error?.messageKey ?? 'diagnostic.syntax.unexpected-end',
        params: error?.params ?? {},
      };
    }
    if (parsed.format === 'jsonl') {
      return { ok: false, reason: 'invalid-schema', detail: file.name };
    }
    loaded.push({ name: file.name, value: toJsValue(parsed.index, file.text) });
  }
  return { ok: true, loaded };
}

function childIdsOf(index: JsonIndex, id: number): number[] {
  const first = index.childStart[id] ?? 0;
  return Array.from(index.children.subarray(first, first + (index.childCount[id] ?? 0)));
}
