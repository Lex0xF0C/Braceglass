import { describe, expect, it } from 'vitest';
import { layoutTreemap, squarify, type Rect } from './treemap';

const area = (rect: Rect) => rect.width * rect.height;

describe('squarify', () => {
  it('reproduces the example of Bruls et al. (6 by 4, sizes 6, 6, 4, 3, 2, 2, 1)', () => {
    const rects = squarify([6, 6, 4, 3, 2, 2, 1], { x: 0, y: 0, width: 6, height: 4 });
    expect(rects.map(area).map((value) => Math.round(value * 1000) / 1000)).toEqual([
      6, 6, 4, 3, 2, 2, 1,
    ]);
    // The first row holds the two largest items side by side along the short side.
    expect(rects[0]).toMatchObject({ x: 0, y: 0, width: 3, height: 2 });
    expect(rects[1]).toMatchObject({ x: 0, y: 2, width: 3, height: 2 });
  });

  it('keeps the input order, fills the rectangle, and gives empty cells to zero sizes', () => {
    const rect = { x: 10, y: 20, width: 300, height: 100 };
    const rects = squarify([1, 0, 5, 2, 2], rect);
    expect(rects[1]).toMatchObject({ width: 0, height: 0 });
    const total = rects.reduce((sum, r) => sum + area(r), 0);
    expect(Math.abs(total - area(rect))).toBeLessThan(1e-6);
    expect(area(rects[2] as Rect) / area(rects[0] as Rect)).toBeCloseTo(5, 6);
    for (const r of rects) {
      expect(r.x).toBeGreaterThanOrEqual(rect.x - 1e-9);
      expect(r.y).toBeGreaterThanOrEqual(rect.y - 1e-9);
      expect(r.x + r.width).toBeLessThanOrEqual(rect.x + rect.width + 1e-9);
      expect(r.y + r.height).toBeLessThanOrEqual(rect.y + rect.height + 1e-9);
    }
  });

  it('returns empty rectangles when there is nothing to lay out', () => {
    expect(squarify([], { x: 0, y: 0, width: 10, height: 10 })).toEqual([]);
    expect(squarify([0], { x: 0, y: 0, width: 10, height: 10 })[0]).toMatchObject({ width: 0 });
  });
});

interface Item {
  readonly name: string;
  readonly size: number;
  readonly children: readonly Item[];
}

describe('layoutTreemap', () => {
  it('nests children inside their parent below its header, parents first', () => {
    const tree: Item = {
      name: 'root',
      size: 10,
      children: [
        { name: 'a', size: 6, children: [{ name: 'a1', size: 6, children: [] }] },
        { name: 'b', size: 4, children: [] },
      ],
    };
    const cells = layoutTreemap(
      tree,
      (item) => item.size,
      (item) => item.children,
      { x: 0, y: 0, width: 400, height: 200 },
      { header: 16, padding: 2, minCell: 24 },
    );
    expect(cells.map((cell) => [cell.item.name, cell.depth, cell.nested])).toEqual([
      ['root', 0, true],
      ['a', 1, true],
      ['a1', 2, false],
      ['b', 1, false],
    ]);
    const a = cells[1]?.rect as Rect;
    const a1 = cells[2]?.rect as Rect;
    expect(a1.y).toBeCloseTo(a.y + 16, 6);
    expect(a1.x).toBeCloseTo(a.x + 2, 6);
    expect(area(cells[1]?.rect as Rect) / area(cells[3]?.rect as Rect)).toBeCloseTo(1.5, 6);
  });

  it('does not nest inside cells that are too small', () => {
    const tree: Item = { name: 'r', size: 1, children: [{ name: 'c', size: 1, children: [] }] };
    const cells = layoutTreemap(
      tree,
      (item) => item.size,
      (item) => item.children,
      { x: 0, y: 0, width: 20, height: 20 },
    );
    expect(cells).toHaveLength(1);
    expect(cells[0]?.nested).toBe(false);
  });
});
