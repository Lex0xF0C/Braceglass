import { describe, expect, it } from 'vitest';
import { layoutGraph } from './graph';

describe('layoutGraph', () => {
  it('puts each node after its predecessors, one column per layer', () => {
    const layout = layoutGraph(
      [40, 40, 40, 40],
      [
        { from: 0, to: 1 },
        { from: 1, to: 2 },
        { from: 0, to: 2 },
        { from: 3, to: 2 },
      ],
    );
    expect(layout.nodes.map((node) => node.layer)).toEqual([0, 1, 2, 0]);
    const [a, b, c] = layout.nodes;
    expect((a?.x ?? 0) < (b?.x ?? 0) && (b?.x ?? 0) < (c?.x ?? 0)).toBe(true);
    expect(layout.edges.every((edge) => !edge.back)).toBe(true);
    expect(layout.edges[0]?.path).toMatch(/^M48,/);
  });

  it('breaks cycles and draws self references as loops', () => {
    const layout = layoutGraph(
      [30, 30],
      [
        { from: 0, to: 1 },
        { from: 1, to: 0 },
        { from: 1, to: 1 },
      ],
    );
    expect(layout.nodes.map((node) => node.layer)).toEqual([0, 1]);
    expect(layout.edges.map((edge) => edge.back)).toEqual([false, true, true]);
  });

  it('keeps nodes of a layer apart and inside the drawing', () => {
    const layout = layoutGraph(
      [20, 50, 30],
      [
        { from: 0, to: 1 },
        { from: 0, to: 2 },
      ],
    );
    const [, b, c] = layout.nodes;
    expect(Math.abs((b?.y ?? 0) - (c?.y ?? 0))).toBeGreaterThanOrEqual(24);
    for (const node of layout.nodes) {
      expect(node.x + node.width).toBeLessThanOrEqual(layout.width);
      expect(node.y + node.height).toBeLessThanOrEqual(layout.height);
    }
    expect(layoutGraph([], [])).toMatchObject({ nodes: [], edges: [] });
  });
});
