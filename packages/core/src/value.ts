/**
 * Converts a node of a {@link JsonIndex} to a plain JavaScript value, for consumers that need one
 * (JSON Schema validation, tests). This is lossy in the same way as `JSON.parse`: numbers become
 * doubles and the last member wins for duplicate names. The conversion is iterative, so deep
 * documents do not overflow the call stack.
 */

import { keyOf } from './navigate';
import { NodeKind, decodeStringContent, type JsonIndex } from './parse';

export type JsonValue =
  null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };

function scalar(index: JsonIndex, source: string, id: number): JsonValue {
  const start = index.start[id] ?? 0;
  const end = index.end[id] ?? 0;
  switch (index.kind[id]) {
    case NodeKind.String:
      return decodeStringContent(source.slice(start + 1, end - 1));
    case NodeKind.Number:
      return Number(source.slice(start, end));
    case NodeKind.True:
      return true;
    case NodeKind.False:
      return false;
    default:
      return null;
  }
}

function setMember(target: { [key: string]: JsonValue }, key: string, value: JsonValue): void {
  // defineProperty keeps a member named "__proto__" as an own property.
  Object.defineProperty(target, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
}

/** The value of node `id` (by default the root) as plain JavaScript data. */
export function toJsValue(index: JsonIndex, source: string, id: number = index.root): JsonValue {
  const make = (node: number): JsonValue => {
    const kind = index.kind[node];
    if (kind === NodeKind.Object) {
      return {};
    }
    if (kind === NodeKind.Array) {
      return [];
    }
    return scalar(index, source, node);
  };
  const rootValue = make(id);
  const stack: { readonly node: number; readonly value: JsonValue }[] = [
    { node: id, value: rootValue },
  ];
  while (stack.length > 0) {
    const { node, value } = stack.pop() as { node: number; value: JsonValue };
    const kind = index.kind[node];
    if (kind !== NodeKind.Object && kind !== NodeKind.Array) {
      continue;
    }
    const first = index.childStart[node] ?? 0;
    const count = index.childCount[node] ?? 0;
    for (let k = 0; k < count; k += 1) {
      const child = index.children[first + k] ?? 0;
      const childValue = make(child);
      if (Array.isArray(value)) {
        value.push(childValue);
      } else if (value !== null && typeof value === 'object') {
        setMember(value, keyOf(index, source, child) ?? '', childValue);
      }
      if (typeof childValue === 'object' && childValue !== null) {
        stack.push({ node: child, value: childValue });
      }
    }
  }
  return rootValue;
}
