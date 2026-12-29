/**
 * Structural diff and JSON Patch (plan: "Structural diff", P1).
 *
 * Two parsed documents are compared by JSON Pointer. Objects are compared member by member (with
 * duplicate names, the last member counts, as in `resolvePointer`); arrays item by item by
 * position, or, when the caller names a member such as `id`, by that member's value. Scalars are
 * compared by value without converting to doubles: strings after decoding escapes, numbers by
 * their exact decimal value, so `1.0` equals `1` and large integers are not rounded.
 *
 * The result is a list of changes in the order of a JSON Patch (RFC 6902) that turns the left
 * document into the right one. Every change is one patch operation.
 */

import { keyOf } from './navigate';
import { NodeKind, decodeStringContent, type JsonIndex } from './parse';
import { escapePointerToken } from './pointer';
import { serializeNode } from './serialize';

export type DiffChangeKind = 'added' | 'removed' | 'changed' | 'moved';

export interface DiffChange {
  readonly kind: DiffChangeKind;
  /** JSON Patch operation of this change. */
  readonly op: 'add' | 'remove' | 'replace' | 'move';
  /** Patch path (pointer into the document as earlier operations have left it). */
  readonly path: string;
  /** Patch `from` of a move. */
  readonly from: string | null;
  /** Node in the left document, or -1 for an addition. */
  readonly leftId: number;
  /** Pointer of `leftId` in the left document, or null. */
  readonly leftPointer: string | null;
  /** Node in the right document, or -1 for a removal. */
  readonly rightId: number;
  /** Pointer of `rightId` in the right document, or null. */
  readonly rightPointer: string | null;
  /**
   * Left-document node to show for this change: the node itself, or for an addition its parent
   * (the object or array that gains the value).
   */
  readonly leftAnchor: string;
}

export interface DiffCounts {
  readonly added: number;
  readonly removed: number;
  readonly changed: number;
  readonly moved: number;
}

export interface DiffOptions {
  /**
   * Member name that identifies array items. An array is matched by it when every item on both
   * sides is an object whose member of that name is a scalar, unique within the array; other
   * arrays are matched by position.
   */
  readonly arrayKey?: string;
  /** Upper bound on changes; above it the diff stops with `budget`. */
  readonly maxChanges?: number;
  /** Upper bound on work steps (node visits and array moves). */
  readonly maxSteps?: number;
}

export type DiffResult =
  | {
      readonly ok: true;
      readonly changes: readonly DiffChange[];
      readonly counts: DiffCounts;
      /** Arrays matched by `arrayKey`. */
      readonly keyedArrays: number;
      /** Arrays that contain an item with `arrayKey` but were matched by position. */
      readonly positionalFallbacks: number;
    }
  | { readonly ok: false; readonly reason: 'budget' };

const DEFAULT_MAX_CHANGES = 200_000;
const DEFAULT_MAX_STEPS = 50_000_000;

interface Task {
  readonly left: number;
  readonly right: number;
  readonly leftPath: string;
  readonly rightPath: string;
}

class BudgetExceeded extends Error {}

/**
 * Exact value of a JSON number lexeme as a comparable string: sign, significant digits, and
 * exponent. `-0` and `0` are equal.
 */
export function canonicalNumber(lexeme: string): string {
  const match = /^(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(lexeme);
  if (!match) {
    return lexeme;
  }
  const fraction = match[3] ?? '';
  let digits = `${match[2] ?? ''}${fraction}`.replace(/^0+/, '');
  if (digits === '') {
    return '0';
  }
  let exponent = BigInt(match[4] ?? '0') - BigInt(fraction.length);
  const trimmed = digits.replace(/0+$/, '');
  exponent += BigInt(digits.length - trimmed.length);
  digits = trimmed;
  return `${match[1] ?? ''}${digits}e${exponent}`;
}

function kindClass(kind: number | undefined): number {
  // true and false are one type with two values.
  return kind === NodeKind.False ? NodeKind.True : (kind ?? NodeKind.Null);
}

function scalarIdentity(index: JsonIndex, source: string, id: number): string {
  const start = index.start[id] ?? 0;
  const end = index.end[id] ?? start;
  switch (index.kind[id]) {
    case NodeKind.String:
      return `s${decodeStringContent(source.slice(start + 1, end - 1))}`;
    case NodeKind.Number:
      return `n${canonicalNumber(source.slice(start, end))}`;
    case NodeKind.True:
      return 't';
    case NodeKind.False:
      return 'f';
    default:
      return 'z';
  }
}

function scalarsEqual(
  left: JsonIndex,
  leftSource: string,
  a: number,
  right: JsonIndex,
  rightSource: string,
  b: number,
): boolean {
  const ka = left.kind[a];
  if (ka !== right.kind[b]) {
    return false;
  }
  if (ka === NodeKind.String || ka === NodeKind.Number) {
    const rawA = leftSource.slice(left.start[a] ?? 0, left.end[a] ?? 0);
    const rawB = rightSource.slice(right.start[b] ?? 0, right.end[b] ?? 0);
    if (rawA === rawB) {
      return true;
    }
    return scalarIdentity(left, leftSource, a) === scalarIdentity(right, rightSource, b);
  }
  return true;
}

function children(index: JsonIndex, id: number): Uint32Array {
  const first = index.childStart[id] ?? 0;
  return index.children.subarray(first, first + (index.childCount[id] ?? 0));
}

/** Members by name; with duplicate names the last one wins. Keeps first-occurrence order. */
function membersByName(index: JsonIndex, source: string, id: number): Map<string, number> {
  const map = new Map<string, number>();
  for (const child of children(index, id)) {
    const name = keyOf(index, source, child) ?? '';
    if (map.has(name)) {
      map.delete(name);
    }
    map.set(name, child);
  }
  return map;
}

/**
 * Identity of each item by member `key`, or null when the array cannot be matched by it. `seen` is
 * set when at least one item has the member.
 */
function keyIdentities(
  index: JsonIndex,
  source: string,
  id: number,
  key: string,
  seen: { value: boolean },
): string[] | null {
  const identities: string[] = [];
  const unique = new Set<string>();
  let usable = true;
  for (const item of children(index, id)) {
    if (index.kind[item] !== NodeKind.Object) {
      usable = false;
      continue;
    }
    const member = membersByName(index, source, item).get(key);
    if (member === undefined) {
      usable = false;
      continue;
    }
    seen.value = true;
    const kind = index.kind[member];
    if (kind === NodeKind.Object || kind === NodeKind.Array) {
      usable = false;
      continue;
    }
    const identity = scalarIdentity(index, source, member);
    if (unique.has(identity)) {
      usable = false;
    }
    unique.add(identity);
    identities.push(identity);
  }
  return usable ? identities : null;
}

/** Compares two documents (or two nodes) and lists the changes as JSON Patch operations. */
export function diffJson(
  left: JsonIndex,
  leftSource: string,
  right: JsonIndex,
  rightSource: string,
  options: DiffOptions = {},
): DiffResult {
  const maxChanges = options.maxChanges ?? DEFAULT_MAX_CHANGES;
  const maxSteps = options.maxSteps ?? DEFAULT_MAX_STEPS;
  const arrayKey =
    options.arrayKey !== undefined && options.arrayKey !== '' ? options.arrayKey : null;
  const changes: DiffChange[] = [];
  const counts = { added: 0, removed: 0, changed: 0, moved: 0 };
  let steps = 0;
  let keyedArrays = 0;
  let positionalFallbacks = 0;

  const step = (amount = 1) => {
    steps += amount;
    if (steps > maxSteps) {
      throw new BudgetExceeded();
    }
  };
  const push = (change: DiffChange) => {
    if (changes.length >= maxChanges) {
      throw new BudgetExceeded();
    }
    changes.push(change);
    counts[change.kind] += 1;
  };
  const replace = (task: Task) =>
    push({
      kind: 'changed',
      op: 'replace',
      path: task.rightPath,
      from: null,
      leftId: task.left,
      leftPointer: task.leftPath,
      rightId: task.right,
      rightPointer: task.rightPath,
      leftAnchor: task.leftPath,
    });
  const remove = (id: number, leftPointer: string, path: string) =>
    push({
      kind: 'removed',
      op: 'remove',
      path,
      from: null,
      leftId: id,
      leftPointer,
      rightId: -1,
      rightPointer: null,
      leftAnchor: leftPointer,
    });
  const add = (id: number, rightPointer: string, leftParent: string) =>
    push({
      kind: 'added',
      op: 'add',
      path: rightPointer,
      from: null,
      leftId: -1,
      leftPointer: null,
      rightId: id,
      rightPointer,
      leftAnchor: leftParent,
    });

  const stack: Task[] = [{ left: left.root, right: right.root, leftPath: '', rightPath: '' }];
  const pending: Task[] = [];

  const diffObject = (task: Task) => {
    const a = membersByName(left, leftSource, task.left);
    const b = membersByName(right, rightSource, task.right);
    step(a.size + b.size);
    for (const [name, child] of a) {
      const token = `/${escapePointerToken(name)}`;
      const other = b.get(name);
      if (other === undefined) {
        remove(child, task.leftPath + token, task.rightPath + token);
      } else {
        pending.push({
          left: child,
          right: other,
          leftPath: task.leftPath + token,
          rightPath: task.rightPath + token,
        });
      }
    }
    for (const [name, child] of b) {
      if (!a.has(name)) {
        add(child, `${task.rightPath}/${escapePointerToken(name)}`, task.leftPath);
      }
    }
  };

  const diffArrayByPosition = (task: Task) => {
    const a = children(left, task.left);
    const b = children(right, task.right);
    step(a.length + b.length);
    const common = Math.min(a.length, b.length);
    for (let k = a.length - 1; k >= common; k -= 1) {
      remove(a[k] ?? 0, `${task.leftPath}/${k}`, `${task.rightPath}/${k}`);
    }
    for (let k = common; k < b.length; k += 1) {
      add(b[k] ?? 0, `${task.rightPath}/${k}`, task.leftPath);
    }
    for (let k = 0; k < common; k += 1) {
      pending.push({
        left: a[k] ?? 0,
        right: b[k] ?? 0,
        leftPath: `${task.leftPath}/${k}`,
        rightPath: `${task.rightPath}/${k}`,
      });
    }
  };

  const diffArrayByKey = (task: Task, aIds: readonly string[], bIds: readonly string[]) => {
    const a = children(left, task.left);
    const b = children(right, task.right);
    step(a.length + b.length);
    const bSet = new Set(bIds);
    const aPosition = new Map(aIds.map((identity, k) => [identity, k]));
    // Removals first, from the end, so that earlier indices stay valid.
    for (let k = a.length - 1; k >= 0; k -= 1) {
      if (!bSet.has(aIds[k] ?? '')) {
        remove(a[k] ?? 0, `${task.leftPath}/${k}`, `${task.rightPath}/${k}`);
      }
    }
    // Working order of the remaining items; positions before `j` are final.
    const working: (string | null)[] = aIds.filter((identity) => bSet.has(identity));
    for (let j = 0; j < b.length; j += 1) {
      const identity = bIds[j] ?? '';
      const from = aPosition.get(identity);
      if (from === undefined) {
        working.splice(j, 0, null);
        add(b[j] ?? 0, `${task.rightPath}/${j}`, task.leftPath);
        continue;
      }
      let position = j;
      while (position < working.length && working[position] !== identity) {
        position += 1;
      }
      step(position - j + 1);
      if (position !== j) {
        working.splice(position, 1);
        working.splice(j, 0, identity);
        push({
          kind: 'moved',
          op: 'move',
          path: `${task.rightPath}/${j}`,
          from: `${task.rightPath}/${position}`,
          leftId: a[from] ?? 0,
          leftPointer: `${task.leftPath}/${from}`,
          rightId: b[j] ?? 0,
          rightPointer: `${task.rightPath}/${j}`,
          leftAnchor: `${task.leftPath}/${from}`,
        });
      }
      pending.push({
        left: a[from] ?? 0,
        right: b[j] ?? 0,
        leftPath: `${task.leftPath}/${from}`,
        rightPath: `${task.rightPath}/${j}`,
      });
    }
  };

  try {
    while (stack.length > 0) {
      const task = stack.pop() as Task;
      step();
      const ka = left.kind[task.left];
      const kb = right.kind[task.right];
      if (kindClass(ka) !== kindClass(kb)) {
        replace(task);
      } else if (ka === NodeKind.Object) {
        diffObject(task);
      } else if (ka === NodeKind.Array) {
        let identities: { a: string[]; b: string[] } | null = null;
        if (arrayKey !== null) {
          const seen = { value: false };
          const aIds = keyIdentities(left, leftSource, task.left, arrayKey, seen);
          const bIds = keyIdentities(right, rightSource, task.right, arrayKey, seen);
          if (aIds && bIds && seen.value) {
            identities = { a: aIds, b: bIds };
          } else if (seen.value) {
            positionalFallbacks += 1;
          }
        }
        if (identities) {
          keyedArrays += 1;
          diffArrayByKey(task, identities.a, identities.b);
        } else {
          diffArrayByPosition(task);
        }
      } else if (!scalarsEqual(left, leftSource, task.left, right, rightSource, task.right)) {
        replace(task);
      }
      // Children in document order: push in reverse onto the LIFO stack.
      for (let k = pending.length - 1; k >= 0; k -= 1) {
        stack.push(pending[k] as Task);
      }
      pending.length = 0;
    }
  } catch (error) {
    if (error instanceof BudgetExceeded) {
      return { ok: false, reason: 'budget' };
    }
    throw error;
  }
  return { ok: true, changes, counts, keyedArrays, positionalFallbacks };
}

/**
 * Writes the changes as a JSON Patch document (RFC 6902), one operation per line. Values are copied
 * from the right document's source, so numbers and escapes stay as written.
 */
export function formatJsonPatch(
  changes: readonly DiffChange[],
  right: JsonIndex,
  rightSource: string,
): string {
  if (changes.length === 0) {
    return '[]\n';
  }
  const lines = changes.map((change) => {
    const path = JSON.stringify(change.path);
    switch (change.op) {
      case 'remove':
        return `{"op":"remove","path":${path}}`;
      case 'move':
        return `{"op":"move","from":${JSON.stringify(change.from ?? '')},"path":${path}}`;
      default:
        return `{"op":"${change.op}","path":${path},"value":${serializeNode(right, rightSource, change.rightId)}}`;
    }
  });
  return `[\n  ${lines.join(',\n  ')}\n]\n`;
}
