/**
 * Shape summary (plan: "Shape summary", P1): for every collection of array items that share a path
 * pattern, how often each member name occurs and which value types it holds.
 *
 * A path pattern is a path with every array index replaced by a wildcard, written as a JSONPath
 * query such as `$['features'][*]['properties']`, so that it can be run as a query. Items of arrays
 * at the same pattern are summarized together, which also covers nested arrays and JSON Lines
 * records (the synthetic root is an array).
 */

import { escapeNormalizedName } from './jsonpath';
import { keyOf, nodePointer } from './navigate';
import { NodeKind, type JsonIndex } from './parse';

/** Value counts per JSON type. */
export interface KindMix {
  readonly object: number;
  readonly array: number;
  readonly string: number;
  readonly number: number;
  readonly boolean: number;
  readonly null: number;
}

export interface ShapeKey {
  readonly key: string;
  /** Number of members with this name across the collection's objects. */
  readonly count: number;
  readonly kinds: KindMix;
}

export interface ShapeCollection {
  /** Path pattern as a JSONPath query with `[*]` for array indices. */
  readonly pattern: string;
  /** JSON Pointer of the first item, for jumping to an example. */
  readonly examplePointer: string;
  /** Array items at this pattern. */
  readonly items: number;
  readonly kinds: KindMix;
  /** Member names of the object items, most frequent first. */
  readonly keys: readonly ShapeKey[];
  /** Further member names left out of `keys`. */
  readonly otherKeys: number;
}

export interface ShapeSummary {
  /** Collections with the most items first. */
  readonly collections: readonly ShapeCollection[];
  /** Collections left out of `collections`. */
  readonly otherCollections: number;
  /** True when the pattern limit was reached; deeper patterns were not summarized. */
  readonly truncated: boolean;
}

export interface ShapeOptions {
  readonly maxCollections?: number;
  readonly maxKeys?: number;
  /** Upper bound on distinct path patterns, which bounds memory on unusual documents. */
  readonly maxPatterns?: number;
}

const BUCKETS = 6;
const B_OBJECT = 0;
const B_ARRAY = 1;
const B_STRING = 2;
const B_NUMBER = 3;
const B_BOOLEAN = 4;
const B_NULL = 5;

function bucketOf(kind: number): number {
  switch (kind) {
    case NodeKind.Object:
      return B_OBJECT;
    case NodeKind.Array:
      return B_ARRAY;
    case NodeKind.String:
      return B_STRING;
    case NodeKind.Number:
      return B_NUMBER;
    case NodeKind.True:
    case NodeKind.False:
      return B_BOOLEAN;
    default:
      return B_NULL;
  }
}

function mixOf(counts: readonly number[], base: number): KindMix {
  return {
    object: counts[base + B_OBJECT] ?? 0,
    array: counts[base + B_ARRAY] ?? 0,
    string: counts[base + B_STRING] ?? 0,
    number: counts[base + B_NUMBER] ?? 0,
    boolean: counts[base + B_BOOLEAN] ?? 0,
    null: counts[base + B_NULL] ?? 0,
  };
}

/** Computes the shape summary of an index produced by `parseJson`. */
export function computeShape(
  index: JsonIndex,
  source: string,
  options: ShapeOptions = {},
): ShapeSummary {
  const maxCollections = options.maxCollections ?? 50;
  const maxKeys = options.maxKeys ?? 200;
  const maxPatterns = options.maxPatterns ?? 100_000;

  // Pattern trie: pattern 0 is the root. A null label is the array-item wildcard.
  const parentOf: number[] = [-1];
  const labelOf: (string | null)[] = [''];
  const firstNode: number[] = [index.root];
  const counts: number[] = [0, 0, 0, 0, 0, 0];
  const itemChild: number[] = [-1];
  const memberChildren: number[][] = [[]];
  const named = new Map<string, number>();
  let truncated = false;

  const addPattern = (parent: number, label: string | null, node: number): number => {
    const id = parentOf.length;
    parentOf.push(parent);
    labelOf.push(label);
    firstNode.push(node);
    itemChild.push(-1);
    memberChildren.push([]);
    for (let b = 0; b < BUCKETS; b += 1) {
      counts.push(0);
    }
    if (label !== null) {
      memberChildren[parent]?.push(id);
    }
    return id;
  };

  const patternOfNode = new Int32Array(index.count).fill(-1);
  patternOfNode[index.root] = 0;
  // Ids are in pre-order, so a parent's pattern is known before its children are visited.
  for (let id = 0; id < index.count; id += 1) {
    if (id === index.root) {
      continue;
    }
    const parent = index.parent[id] ?? -1;
    const parentPattern = parent >= 0 ? (patternOfNode[parent] ?? -1) : -1;
    if (parentPattern < 0) {
      continue;
    }
    let pattern: number;
    if (index.kind[parent] === NodeKind.Array) {
      pattern = itemChild[parentPattern] ?? -1;
      if (pattern < 0) {
        if (parentOf.length >= maxPatterns) {
          truncated = true;
          continue;
        }
        pattern = addPattern(parentPattern, null, id);
        itemChild[parentPattern] = pattern;
      }
    } else {
      const key = keyOf(index, source, id) ?? '';
      const lookup = `${parentPattern}\u0000${key}`;
      pattern = named.get(lookup) ?? -1;
      if (pattern < 0) {
        if (parentOf.length >= maxPatterns) {
          truncated = true;
          continue;
        }
        pattern = addPattern(parentPattern, key, id);
        named.set(lookup, pattern);
      }
    }
    patternOfNode[id] = pattern;
    const slot = pattern * BUCKETS + bucketOf(index.kind[id] ?? NodeKind.Null);
    counts[slot] = (counts[slot] ?? 0) + 1;
  }

  const formatPattern = (pattern: number): string => {
    const labels: (string | null)[] = [];
    for (let p = pattern; p > 0; p = parentOf[p] ?? 0) {
      labels.push(labelOf[p] ?? null);
    }
    labels.reverse();
    const segments = labels.map((label) =>
      label === null ? '[*]' : `['${escapeNormalizedName(label)}']`,
    );
    return `$${segments.join('')}`;
  };

  const total = (pattern: number): number => {
    let sum = 0;
    for (let b = 0; b < BUCKETS; b += 1) {
      sum += counts[pattern * BUCKETS + b] ?? 0;
    }
    return sum;
  };

  const collections: number[] = [];
  for (let p = 1; p < parentOf.length; p += 1) {
    if (labelOf[p] === null) {
      collections.push(p);
    }
  }
  collections.sort((a, b) => total(b) - total(a) || a - b);

  const result: ShapeCollection[] = collections.slice(0, maxCollections).map((pattern) => {
    const keys = (memberChildren[pattern] ?? [])
      .map((child) => ({
        key: labelOf[child] ?? '',
        count: total(child),
        kinds: mixOf(counts, child * BUCKETS),
      }))
      .sort((a, b) => b.count - a.count || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
    return {
      pattern: formatPattern(pattern),
      examplePointer: nodePointer(index, source, firstNode[pattern] ?? index.root),
      items: total(pattern),
      kinds: mixOf(counts, pattern * BUCKETS),
      keys: keys.slice(0, maxKeys),
      otherKeys: Math.max(0, keys.length - maxKeys),
    };
  });

  return {
    collections: result,
    otherCollections: Math.max(0, collections.length - maxCollections),
    truncated,
  };
}
