/**
 * Navigation over a {@link JsonIndex}: pointers, keys, offsets, and child slices. These helpers are
 * shared by the worker (which owns the index) and by tests.
 */

import { formatNormalizedPath, type PathSegment } from './jsonpath';
import { NO_KEY, NodeKind, decodeStringContent, type JsonIndex } from './parse';
import { formatPointer, parsePointer } from './pointer';

export function isContainer(index: JsonIndex, id: number): boolean {
  const kind = index.kind[id];
  return kind === NodeKind.Object || kind === NodeKind.Array;
}

/** Decoded member name of `id`, or `null` when it is not an object member. */
export function keyOf(index: JsonIndex, source: string, id: number): string | null {
  const ks = index.keyStart[id];
  if (ks === undefined || ks === NO_KEY) {
    return null;
  }
  const ke = index.keyEnd[id] ?? ks;
  return decodeStringContent(source.slice(ks + 1, ke - 1));
}

/** Position of `id` among its parent's children, or -1 for the root. */
export function indexInParent(index: JsonIndex, id: number): number {
  const parent = index.parent[id] ?? -1;
  if (parent < 0) {
    return -1;
  }
  // Children are stored in increasing id order, so binary search works.
  let lo = index.childStart[parent] ?? 0;
  let hi = lo + (index.childCount[parent] ?? 0) - 1;
  const base = lo;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const value = index.children[mid] ?? 0;
    if (value === id) {
      return mid - base;
    }
    if (value < id) {
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return -1;
}

/** Path from the root to `id`, as member names and array indices. */
export function pathSegments(index: JsonIndex, source: string, id: number): PathSegment[] {
  const segments: PathSegment[] = [];
  let current = id;
  while ((index.parent[current] ?? -1) >= 0) {
    const parent = index.parent[current] ?? -1;
    if (index.kind[parent] === NodeKind.Object) {
      segments.push({ type: 'name', name: keyOf(index, source, current) ?? '' });
    } else {
      segments.push({ type: 'index', index: indexInParent(index, current) });
    }
    current = parent;
  }
  return segments.reverse();
}

/** JSON Pointer (RFC 6901) of `id`. */
export function nodePointer(index: JsonIndex, source: string, id: number): string {
  return formatPointer(
    pathSegments(index, source, id).map((s) => (s.type === 'name' ? s.name : s.index)),
  );
}

/** Normalized JSONPath (RFC 9535 §2.7) of `id`. */
export function nodeJsonPath(index: JsonIndex, source: string, id: number): string {
  return formatNormalizedPath(pathSegments(index, source, id));
}

export function nodeDepth(index: JsonIndex, id: number): number {
  let depth = 0;
  let current = index.parent[id] ?? -1;
  while (current >= 0) {
    depth += 1;
    current = index.parent[current] ?? -1;
  }
  return depth;
}

/** Start of the node's span: its key when it is an object member, else its value. */
export function spanStart(index: JsonIndex, id: number): number {
  const ks = index.keyStart[id] ?? NO_KEY;
  return ks === NO_KEY ? (index.start[id] ?? 0) : ks;
}

/**
 * Deepest node whose span (key included) contains `offset`. The end is inclusive so that a caret
 * placed just after a value still selects it. Returns the root when nothing deeper matches.
 */
export function nodeAtOffset(index: JsonIndex, offset: number): number {
  let current = index.root;
  for (;;) {
    if (!isContainer(index, current)) {
      return current;
    }
    const first = index.childStart[current] ?? 0;
    const count = index.childCount[current] ?? 0;
    // Binary search for the last child whose span starts at or before the offset.
    let lo = 0;
    let hi = count - 1;
    let found = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >>> 1;
      const child = index.children[first + mid] ?? 0;
      if (spanStart(index, child) <= offset) {
        found = child;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    if (found < 0 || offset > (index.end[found] ?? 0)) {
      return current;
    }
    current = found;
  }
}

/**
 * Resolves a pointer to a node id. With duplicate keys, the last member wins, matching what most
 * parsers (including `JSON.parse`) keep. Returns `null` when the pointer does not resolve.
 */
export function resolvePointer(index: JsonIndex, source: string, pointer: string): number | null {
  const parsed = parsePointer(pointer);
  if (!parsed.ok) {
    return null;
  }
  let current = index.root;
  for (const token of parsed.tokens) {
    const kind = index.kind[current];
    const first = index.childStart[current] ?? 0;
    const count = index.childCount[current] ?? 0;
    if (kind === NodeKind.Array) {
      if (!/^(0|[1-9][0-9]*)$/.test(token)) {
        return null;
      }
      const position = Number(token);
      if (position >= count) {
        return null;
      }
      current = index.children[first + position] ?? 0;
    } else if (kind === NodeKind.Object) {
      let match = -1;
      for (let k = count - 1; k >= 0; k -= 1) {
        const child = index.children[first + k] ?? 0;
        if (keyOf(index, source, child) === token) {
          match = child;
          break;
        }
      }
      if (match < 0) {
        return null;
      }
      current = match;
    } else {
      return null;
    }
  }
  return current;
}

/** Child ids of a container, optionally a slice (`offset`, `limit`) for lazy tree expansion. */
export function childIds(index: JsonIndex, id: number, offset = 0, limit = Infinity): number[] {
  const first = index.childStart[id] ?? 0;
  const count = isContainer(index, id) ? (index.childCount[id] ?? 0) : 0;
  const from = Math.max(0, Math.min(offset, count));
  const to = Math.min(count, from + limit);
  return Array.from(index.children.subarray(first + from, first + to));
}

/** Raw source text of a scalar, shortened to `maxLength` code units with an ellipsis. */
export function scalarPreview(
  index: JsonIndex,
  source: string,
  id: number,
  maxLength = 120,
): string {
  const start = index.start[id] ?? 0;
  const end = index.end[id] ?? start;
  if (end - start <= maxLength) {
    return source.slice(start, end);
  }
  return `${source.slice(start, start + maxLength - 1)}…`;
}
