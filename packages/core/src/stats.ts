/** Document statistics (plan: "Statistics", P0). One pass over the index. */

import { keyOf, nodePointer } from './navigate';
import { NO_KEY, NodeKind, type JsonIndex } from './parse';

export interface KeyFrequency {
  readonly key: string;
  readonly count: number;
}

export interface SubtreeSize {
  readonly pointer: string;
  readonly kind: 'object' | 'array';
  /** Size of the subtree's source text in UTF-16 code units. */
  readonly length: number;
  readonly nodes: number;
}

export interface JsonStats {
  /** Values in the document (the synthetic JSON Lines container is not counted). */
  readonly nodes: number;
  readonly objects: number;
  readonly arrays: number;
  readonly strings: number;
  readonly numbers: number;
  readonly booleans: number;
  readonly nulls: number;
  /** Deepest nesting level; a top-level value (or JSON Lines record) is level 0. */
  readonly maxDepth: number;
  readonly members: number;
  readonly distinctKeys: number;
  readonly topKeys: readonly KeyFrequency[];
  readonly maxObjectMembers: number;
  readonly maxArrayLength: number;
  readonly emptyContainers: number;
  readonly longestString: number;
  readonly largestSubtrees: readonly SubtreeSize[];
}

export interface StatsOptions {
  readonly topKeys?: number;
  readonly topSubtrees?: number;
}

/** Computes statistics for an index produced by `parseJson`. */
export function computeStats(
  index: JsonIndex,
  source: string,
  options: StatsOptions = {},
): JsonStats {
  const topKeyCount = options.topKeys ?? 20;
  const topSubtreeCount = options.topSubtrees ?? 10;
  const counts = [0, 0, 0, 0, 0, 0, 0];
  const depth = new Uint32Array(index.count);
  const subtreeNodes = new Uint32Array(index.count);
  const keyCounts = new Map<string, number>();
  let maxDepth = 0;
  let members = 0;
  let maxObjectMembers = 0;
  let maxArrayLength = 0;
  let emptyContainers = 0;
  let longestString = 0;
  const skip = index.synthetic ? index.root : -1;

  // Ids are in pre-order, so a parent is always visited before its children.
  for (let id = 0; id < index.count; id += 1) {
    if (id === skip) {
      continue;
    }
    const kind = index.kind[id] ?? NodeKind.Null;
    counts[kind] = (counts[kind] ?? 0) + 1;
    const parent = index.parent[id] ?? -1;
    const level = parent < 0 || parent === skip ? 0 : (depth[parent] ?? 0) + 1;
    depth[id] = level;
    if (level > maxDepth) {
      maxDepth = level;
    }
    if ((index.keyStart[id] ?? NO_KEY) !== NO_KEY) {
      members += 1;
      const key = keyOf(index, source, id) ?? '';
      keyCounts.set(key, (keyCounts.get(key) ?? 0) + 1);
    }
    if (kind === NodeKind.Object || kind === NodeKind.Array) {
      const n = index.childCount[id] ?? 0;
      if (n === 0) {
        emptyContainers += 1;
      }
      if (kind === NodeKind.Object && n > maxObjectMembers) {
        maxObjectMembers = n;
      }
      if (kind === NodeKind.Array && n > maxArrayLength) {
        maxArrayLength = n;
      }
    } else if (kind === NodeKind.String) {
      const length = (index.end[id] ?? 0) - (index.start[id] ?? 0) - 2;
      if (length > longestString) {
        longestString = length;
      }
    }
  }

  // Subtree node counts, children before parents (reverse pre-order).
  for (let id = index.count - 1; id >= 0; id -= 1) {
    subtreeNodes[id] = (subtreeNodes[id] ?? 0) + 1;
    const parent = index.parent[id] ?? -1;
    if (parent >= 0) {
      subtreeNodes[parent] = (subtreeNodes[parent] ?? 0) + (subtreeNodes[id] ?? 0);
    }
  }

  const topKeys = [...keyCounts.entries()]
    .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .slice(0, topKeyCount)
    .map(([key, count]) => ({ key, count }));

  // Largest containers other than the document root, by source length.
  const candidates: number[] = [];
  for (let id = 0; id < index.count; id += 1) {
    const kind = index.kind[id];
    if (id === index.root || (kind !== NodeKind.Object && kind !== NodeKind.Array)) {
      continue;
    }
    candidates.push(id);
  }
  const length = (id: number) => (index.end[id] ?? 0) - (index.start[id] ?? 0);
  candidates.sort((a, b) => length(b) - length(a) || a - b);
  const largestSubtrees = candidates.slice(0, topSubtreeCount).map((id) => ({
    pointer: nodePointer(index, source, id),
    kind: index.kind[id] === NodeKind.Object ? ('object' as const) : ('array' as const),
    length: length(id),
    nodes: subtreeNodes[id] ?? 1,
  }));

  return {
    nodes: index.count - (index.synthetic ? 1 : 0),
    objects: counts[NodeKind.Object] ?? 0,
    arrays: counts[NodeKind.Array] ?? 0,
    strings: counts[NodeKind.String] ?? 0,
    numbers: counts[NodeKind.Number] ?? 0,
    booleans: (counts[NodeKind.True] ?? 0) + (counts[NodeKind.False] ?? 0),
    nulls: counts[NodeKind.Null] ?? 0,
    maxDepth,
    members,
    distinctKeys: keyCounts.size,
    topKeys,
    maxObjectMembers,
    maxArrayLength,
    emptyContainers,
    longestString,
    largestSubtrees,
  };
}
