/**
 * Table view of an array of objects (plan: "Table view", P1): one row per item, one column per
 * member name, and CSV export (RFC 4180).
 *
 * Columns are the member names of the object items in order of first appearance. With duplicate
 * names the last member counts, as in `resolvePointer`. Items that are not objects get their value
 * in a separate value column, so that no item is dropped.
 */

import { keyOf, nodePointer } from './navigate';
import { NodeKind, decodeStringContent, type JsonIndex } from './parse';
import { serializeNode } from './serialize';

export interface TableColumn {
  readonly key: string;
  /** Items that have this member. */
  readonly count: number;
}

export interface TableLayout {
  /** The array shown. */
  readonly id: number;
  readonly items: number;
  readonly objectItems: number;
  readonly columns: readonly TableColumn[];
  /** True when some items are not objects; their values go in the value column. */
  readonly valueColumn: boolean;
}

/** One cell: the member's node id, or -1 when the item has no such member. */
export type TableRowIds = readonly number[];

export interface TableCandidate {
  readonly pointer: string;
  readonly items: number;
  readonly objectItems: number;
}

export interface CsvOptions {
  /**
   * Prefixes text that starts with `=`, `+`, `-`, `@`, tab, or carriage return with `'`, so that
   * spreadsheet applications do not run it as a formula.
   */
  readonly protectFormulas?: boolean;
  /** Starts the file with a UTF-8 byte order mark, which some spreadsheet applications need. */
  readonly byteOrderMark?: boolean;
  /** Columns written, by default all of `layout.columns`. */
  readonly columns?: readonly TableColumn[];
}

function itemsOf(index: JsonIndex, id: number): Uint32Array {
  const first = index.childStart[id] ?? 0;
  return index.children.subarray(first, first + (index.childCount[id] ?? 0));
}

/** Arrays with at least one object item where at least half the items are objects. */
export function tableCandidates(
  index: JsonIndex,
  source: string,
  maxCandidates = 50,
): TableCandidate[] {
  const found: { id: number; items: number; objectItems: number }[] = [];
  for (let id = 0; id < index.count; id += 1) {
    if (index.kind[id] !== NodeKind.Array) {
      continue;
    }
    const items = itemsOf(index, id);
    let objectItems = 0;
    for (const item of items) {
      if (index.kind[item] === NodeKind.Object) {
        objectItems += 1;
      }
    }
    if (objectItems > 0 && objectItems * 2 >= items.length) {
      found.push({ id, items: items.length, objectItems });
    }
  }
  found.sort((a, b) => b.items - a.items || a.id - b.id);
  return found.slice(0, maxCandidates).map((entry) => ({
    pointer: nodePointer(index, source, entry.id),
    items: entry.items,
    objectItems: entry.objectItems,
  }));
}

/** The array itself, or the nearest array that contains `id`; -1 when there is none. */
export function tableArrayFor(index: JsonIndex, id: number): number {
  for (let current = id; current >= 0; current = index.parent[current] ?? -1) {
    if (index.kind[current] === NodeKind.Array) {
      return current;
    }
  }
  return -1;
}

/** Columns of the table for array `id`. */
export function tableLayout(index: JsonIndex, source: string, id: number): TableLayout {
  const columns = new Map<string, number>();
  let objectItems = 0;
  let valueColumn = false;
  for (const item of itemsOf(index, id)) {
    if (index.kind[item] !== NodeKind.Object) {
      valueColumn = true;
      continue;
    }
    objectItems += 1;
    const seen = new Set<string>();
    for (const member of itemsOf(index, item)) {
      const key = keyOf(index, source, member) ?? '';
      if (!seen.has(key)) {
        seen.add(key);
        columns.set(key, (columns.get(key) ?? 0) + 1);
      }
    }
  }
  return {
    id,
    items: index.childCount[id] ?? 0,
    objectItems,
    columns: [...columns].map(([key, count]) => ({ key, count })),
    valueColumn,
  };
}

/** Member ids per column for one item; with duplicate names the last member wins. */
function rowIds(
  index: JsonIndex,
  source: string,
  item: number,
  positions: ReadonlyMap<string, number>,
  width: number,
): number[] {
  const cells = new Array<number>(width).fill(-1);
  if (index.kind[item] !== NodeKind.Object) {
    return cells;
  }
  for (const member of itemsOf(index, item)) {
    const position = positions.get(keyOf(index, source, member) ?? '');
    if (position !== undefined) {
      cells[position] = member;
    }
  }
  return cells;
}

/** Items `offset` to `offset + limit` of the table, as item ids and cell ids per column. */
export function tableRows(
  index: JsonIndex,
  source: string,
  layout: TableLayout,
  columns: readonly TableColumn[],
  offset: number,
  limit: number,
): { readonly item: number; readonly cells: TableRowIds }[] {
  const positions = new Map(columns.map((column, position) => [column.key, position]));
  const items = itemsOf(index, layout.id);
  const from = Math.max(0, Math.min(offset, items.length));
  const to = Math.min(items.length, from + Math.max(0, limit));
  const rows: { item: number; cells: TableRowIds }[] = [];
  for (let k = from; k < to; k += 1) {
    const item = items[k] ?? 0;
    rows.push({ item, cells: rowIds(index, source, item, positions, columns.length) });
  }
  return rows;
}

/** Text of one value for a table cell or CSV field: strings decoded, containers as JSON. */
export function cellText(index: JsonIndex, source: string, id: number): string {
  const start = index.start[id] ?? 0;
  const end = index.end[id] ?? start;
  switch (index.kind[id]) {
    case NodeKind.String:
      return decodeStringContent(source.slice(start + 1, end - 1));
    case NodeKind.Object:
    case NodeKind.Array:
      return serializeNode(index, source, id);
    default:
      return source.slice(start, end);
  }
}

const FORMULA_START = /^[=+\-@\t\r]/;

function csvField(text: string): string {
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/**
 * The whole table as CSV (RFC 4180: comma separated, CRLF line ends, quoted fields where needed).
 * Missing members and `null` are empty fields; nested objects and arrays are minified JSON; the
 * value column, when present, is headed by `valueHeader`.
 */
export function tableCsv(
  index: JsonIndex,
  source: string,
  layout: TableLayout,
  valueHeader: string,
  options: CsvOptions = {},
): string {
  const columns = options.columns ?? layout.columns;
  const protect = options.protectFormulas ?? true;
  const text = (id: number, isString: boolean) => {
    const value = cellText(index, source, id);
    return protect && isString && FORMULA_START.test(value) ? `'${value}` : value;
  };
  const field = (id: number) => {
    if (id < 0 || index.kind[id] === NodeKind.Null) {
      return '';
    }
    return csvField(text(id, index.kind[id] === NodeKind.String));
  };
  const header = columns.map((column) =>
    csvField(protect && FORMULA_START.test(column.key) ? `'${column.key}` : column.key),
  );
  if (layout.valueColumn) {
    header.push(csvField(valueHeader));
  }
  const lines = [header.join(',')];
  const positions = new Map(columns.map((column, position) => [column.key, position]));
  for (const item of itemsOf(index, layout.id)) {
    const cells = rowIds(index, source, item, positions, columns.length).map(field);
    if (layout.valueColumn) {
      cells.push(index.kind[item] === NodeKind.Object ? '' : field(item));
    }
    lines.push(cells.join(','));
  }
  return `${options.byteOrderMark ? '\ufeff' : ''}${lines.join('\r\n')}\r\n`;
}
