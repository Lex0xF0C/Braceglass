/**
 * Source-preserving formatting (plan: "Editor: format, minify, sort keys"). Strings, numbers, and
 * keys are copied from the source as written, so big integers, escapes, and duplicate keys survive.
 * Comments are dropped; callers warn when the document had any.
 */

import { keyOf } from './navigate';
import { NodeKind, type JsonIndex } from './parse';

export interface SerializeOptions {
  /** Spaces per level (0 = minified). JSON Lines records are always written one per line. */
  readonly indent: number;
  /** Sorts object members by key (UTF-16 code unit order). Stable for duplicate keys. */
  readonly sortKeys?: boolean;
}

/** Writes the document described by `index` with new whitespace. */
export function serializeJson(index: JsonIndex, source: string, options: SerializeOptions): string {
  if (index.synthetic) {
    const records: string[] = [];
    const first = index.childStart[index.root] ?? 0;
    const count = index.childCount[index.root] ?? 0;
    for (let k = 0; k < count; k += 1) {
      records.push(
        writeValue(index, source, index.children[first + k] ?? 0, 0, options.sortKeys ?? false),
      );
    }
    return `${records.join('\n')}\n`;
  }
  return writeValue(index, source, index.root, options.indent, options.sortKeys ?? false);
}

interface Frame {
  readonly id: number;
  readonly order: readonly number[];
  next: number;
  readonly isObject: boolean;
}

function orderedChildren(
  index: JsonIndex,
  source: string,
  id: number,
  sortKeys: boolean,
): number[] {
  const first = index.childStart[id] ?? 0;
  const count = index.childCount[id] ?? 0;
  const order = Array.from(index.children.subarray(first, first + count));
  if (sortKeys && index.kind[id] === NodeKind.Object) {
    const keys = new Map(order.map((child) => [child, keyOf(index, source, child) ?? '']));
    order.sort((a, b) => {
      const ka = keys.get(a) ?? '';
      const kb = keys.get(b) ?? '';
      return ka < kb ? -1 : ka > kb ? 1 : a - b;
    });
  }
  return order;
}

/**
 * Writes one node (and its subtree) minified, copying strings, numbers, and keys from the source.
 * Used for JSON Patch values.
 */
export function serializeNode(index: JsonIndex, source: string, id: number): string {
  return writeValue(index, source, id, 0, false);
}

function writeValue(
  index: JsonIndex,
  source: string,
  rootId: number,
  indent: number,
  sortKeys: boolean,
): string {
  const parts: string[] = [];
  const pad = (level: number) => (indent > 0 ? `\n${' '.repeat(indent * level)}` : '');
  const colon = indent > 0 ? ': ' : ':';

  const writeScalarOrOpen = (id: number, stack: Frame[]) => {
    const kind = index.kind[id];
    if (kind === NodeKind.Object || kind === NodeKind.Array) {
      const isObject = kind === NodeKind.Object;
      const order = orderedChildren(index, source, id, sortKeys);
      if (order.length === 0) {
        parts.push(isObject ? '{}' : '[]');
        return;
      }
      parts.push(isObject ? '{' : '[');
      stack.push({ id, order, next: 0, isObject });
      return;
    }
    parts.push(source.slice(index.start[id] ?? 0, index.end[id] ?? 0));
  };

  const stack: Frame[] = [];
  writeScalarOrOpen(rootId, stack);
  while (stack.length > 0) {
    const frame = stack[stack.length - 1];
    if (!frame) {
      break;
    }
    const level = stack.length;
    if (frame.next >= frame.order.length) {
      stack.pop();
      parts.push(pad(level - 1), frame.isObject ? '}' : ']');
      continue;
    }
    const child = frame.order[frame.next] ?? 0;
    parts.push(frame.next === 0 ? pad(level) : `,${pad(level)}`);
    frame.next += 1;
    if (frame.isObject) {
      parts.push(source.slice(index.keyStart[child] ?? 0, index.keyEnd[child] ?? 0), colon);
    }
    writeScalarOrOpen(child, stack);
  }
  return parts.join('');
}
