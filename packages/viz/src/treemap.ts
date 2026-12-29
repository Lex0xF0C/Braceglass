/**
 * Treemap layout (plan: "Treemap", P1). Pure geometry, no DOM: the app draws the cells as SVG or on
 * a canvas.
 *
 * Rectangles are placed with the squarified algorithm (Bruls, Huizing, and van Wijk, "Squarified
 * Treemaps", 2000): items sorted by size are added to a row along the shorter side as long as that
 * does not make the worst aspect ratio in the row worse.
 */

export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/**
 * Splits `rect` into one rectangle per size, with areas proportional to the sizes. The result is in
 * the order of `sizes`; sizes that are zero or negative get empty rectangles.
 */
export function squarify(sizes: readonly number[], rect: Rect): Rect[] {
  const result: Rect[] = sizes.map(() => ({ x: rect.x, y: rect.y, width: 0, height: 0 }));
  const order = sizes
    .map((size, position) => ({ size, position }))
    .filter((entry) => entry.size > 0 && Number.isFinite(entry.size))
    .sort((a, b) => b.size - a.size || a.position - b.position);
  const total = order.reduce((sum, entry) => sum + entry.size, 0);
  if (total <= 0 || rect.width <= 0 || rect.height <= 0) {
    return result;
  }
  const scale = (rect.width * rect.height) / total;
  const areas = order.map((entry) => entry.size * scale);

  let free = { ...rect };
  let start = 0;
  while (start < areas.length) {
    const side = Math.min(free.width, free.height);
    let end = start + 1;
    let rowSum = areas[start] ?? 0;
    let best = worstRatio(areas, start, end, rowSum, side);
    while (end < areas.length) {
      const nextSum = rowSum + (areas[end] ?? 0);
      const next = worstRatio(areas, start, end + 1, nextSum, side);
      if (next > best) {
        break;
      }
      best = next;
      rowSum = nextSum;
      end += 1;
    }
    // Lay the row along the shorter side.
    const horizontal = free.width >= free.height;
    const thickness = side > 0 ? rowSum / side : 0;
    let offset = 0;
    for (let k = start; k < end; k += 1) {
      const length = thickness > 0 ? (areas[k] ?? 0) / thickness : 0;
      const entry = order[k];
      if (entry) {
        result[entry.position] = horizontal
          ? { x: free.x, y: free.y + offset, width: thickness, height: length }
          : { x: free.x + offset, y: free.y, width: length, height: thickness };
      }
      offset += length;
    }
    free = horizontal
      ? {
          x: free.x + thickness,
          y: free.y,
          width: Math.max(0, free.width - thickness),
          height: free.height,
        }
      : {
          x: free.x,
          y: free.y + thickness,
          width: free.width,
          height: Math.max(0, free.height - thickness),
        };
    start = end;
  }
  return result;
}

/** Largest aspect ratio (≥ 1) of the rectangles of a row laid along a side of length `side`. */
function worstRatio(
  areas: readonly number[],
  start: number,
  end: number,
  sum: number,
  side: number,
): number {
  if (sum <= 0 || side <= 0) {
    return Infinity;
  }
  let max = 0;
  let min = Infinity;
  for (let k = start; k < end; k += 1) {
    const area = areas[k] ?? 0;
    max = Math.max(max, area);
    min = Math.min(min, area);
  }
  const side2 = side * side;
  const sum2 = sum * sum;
  return Math.max((side2 * max) / sum2, sum2 / (side2 * min));
}

export interface TreemapOptions {
  /** Height reserved at the top of a container for its label. */
  readonly header?: number;
  /** Space between a container's border and its children. */
  readonly padding?: number;
  /** Children are not laid out inside cells smaller than this in either direction. */
  readonly minCell?: number;
}

export interface TreemapCell<T> {
  readonly item: T;
  /** 0 for the root. */
  readonly depth: number;
  readonly rect: Rect;
  /** True when the item has children that were laid out inside this cell. */
  readonly nested: boolean;
}

/**
 * Lays out a tree as nested treemap cells, parents before their children (so that drawing in
 * order puts children on top).
 */
export function layoutTreemap<T>(
  root: T,
  sizeOf: (item: T) => number,
  childrenOf: (item: T) => readonly T[],
  rect: Rect,
  options: TreemapOptions = {},
): TreemapCell<T>[] {
  const header = options.header ?? 16;
  const padding = options.padding ?? 2;
  const minCell = options.minCell ?? 24;
  const cells: TreemapCell<T>[] = [];
  const stack: { item: T; depth: number; rect: Rect }[] = [{ item: root, depth: 0, rect }];
  while (stack.length > 0) {
    const current = stack.pop() as { item: T; depth: number; rect: Rect };
    const children = childrenOf(current.item);
    const inner: Rect = {
      x: current.rect.x + padding,
      y: current.rect.y + header,
      width: current.rect.width - 2 * padding,
      height: current.rect.height - header - padding,
    };
    const nested =
      children.length > 0 &&
      current.rect.width >= minCell &&
      current.rect.height >= minCell + header &&
      inner.width > 0 &&
      inner.height > 0;
    cells.push({ item: current.item, depth: current.depth, rect: current.rect, nested });
    if (!nested) {
      continue;
    }
    const rects = squarify(children.map(sizeOf), inner);
    for (let k = children.length - 1; k >= 0; k -= 1) {
      const child = children[k] as T;
      const childRect = rects[k];
      if (childRect && childRect.width > 0 && childRect.height > 0) {
        stack.push({ item: child, depth: current.depth + 1, rect: childRect });
      }
    }
  }
  return cells;
}
