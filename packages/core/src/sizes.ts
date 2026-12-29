/**
 * Subtree sizes for the treemap (plan: "Treemap", P1): the size of a value is the UTF-8 byte
 * length of its source text, whitespace and comments inside it included.
 */

import { indexInParent, keyOf, nodePointer } from './navigate';
import { NodeKind, type JsonIndex } from './parse';
import { escapePointerToken } from './pointer';

export interface SizeNode {
  readonly id: number;
  readonly pointer: string;
  /** Member name, or null for array items and the root. */
  readonly key: string | null;
  /** Position in the parent array, or null. */
  readonly index: number | null;
  readonly kind: NodeKind;
  readonly bytes: number;
  readonly childCount: number;
  /** Largest children first; empty for scalars and below the depth limit. */
  readonly children: SizeNode[];
  /** Children left out of `children` (at the node limits), with their total size. */
  readonly others: { readonly count: number; readonly bytes: number } | null;
}

export interface SizeTreeOptions {
  /** Levels below the root to include (default 3). */
  readonly depth?: number;
  /** Children listed per container (default 40). */
  readonly maxChildren?: number;
  /** Nodes in the whole tree (default 2,000). */
  readonly maxNodes?: number;
}

/** UTF-8 byte length of `source.slice(start, end)` without building the substring. */
export function utf8Length(source: string, start: number, end: number): number {
  let bytes = 0;
  for (let k = start; k < end; k += 1) {
    const code = source.charCodeAt(k);
    if (code < 0x80) {
      bytes += 1;
    } else if (code < 0x800) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff && k + 1 < end) {
      const next = source.charCodeAt(k + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        k += 1;
      } else {
        bytes += 3;
      }
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

/** Sizes of `id` and its descendants down to `depth` levels, breadth first within the limits. */
export function sizeTree(
  index: JsonIndex,
  source: string,
  id: number,
  options: SizeTreeOptions = {},
): SizeNode {
  const depth = options.depth ?? 3;
  const maxChildren = options.maxChildren ?? 40;
  const maxNodes = options.maxNodes ?? 2000;
  const make = (node: number, pointer: string, bytes: number): SizeNode => {
    const parent = index.parent[node] ?? -1;
    const inArray = parent >= 0 && index.kind[parent] === NodeKind.Array;
    const kind = (index.kind[node] ?? NodeKind.Null) as NodeKind;
    const container = kind === NodeKind.Object || kind === NodeKind.Array;
    return {
      id: node,
      pointer,
      key: inArray ? null : keyOf(index, source, node),
      index: inArray ? indexInParent(index, node) : null,
      kind,
      bytes,
      childCount: container ? (index.childCount[node] ?? 0) : 0,
      children: [],
      others: null,
    };
  };
  const root = make(
    id,
    nodePointer(index, source, id),
    utf8Length(source, index.start[id] ?? 0, index.end[id] ?? 0),
  );
  let total = 1;
  let level: SizeNode[] = [root];
  for (let current = 0; current < depth && level.length > 0; current += 1) {
    const next: SizeNode[] = [];
    for (const node of level) {
      const count = node.childCount;
      if (count === 0) {
        continue;
      }
      const first = index.childStart[node.id] ?? 0;
      const ids = Array.from(index.children.subarray(first, first + count));
      const isArray = node.kind === NodeKind.Array;
      const bytes = new Map(
        ids.map((child) => [
          child,
          utf8Length(source, index.start[child] ?? 0, index.end[child] ?? 0),
        ]),
      );
      ids.sort((a, b) => (bytes.get(b) ?? 0) - (bytes.get(a) ?? 0) || a - b);
      const room = Math.max(0, Math.min(maxChildren, maxNodes - total));
      const listed = ids.slice(0, room);
      for (const child of listed) {
        const token = isArray
          ? String(indexInParent(index, child))
          : escapePointerToken(keyOf(index, source, child) ?? '');
        const entry = make(child, `${node.pointer}/${token}`, bytes.get(child) ?? 0);
        node.children.push(entry);
        next.push(entry);
      }
      total += listed.length;
      if (listed.length < count) {
        // Members and items only: separators and whitespace between them are not counted.
        let otherBytes = 0;
        for (const child of ids.slice(room)) {
          otherBytes += bytes.get(child) ?? 0;
        }
        (node as { others: SizeNode['others'] }).others = {
          count: count - listed.length,
          bytes: otherBytes,
        };
      }
    }
    level = next;
  }
  return root;
}
