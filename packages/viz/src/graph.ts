/**
 * Layered layout of a directed graph (plan: "Schema reading", the `$ref` graph). Pure geometry, no
 * DOM. A simplified Sugiyama method: cycles are broken by reversing back edges found by a depth-first
 * search, nodes get the layer of their longest path from a source, each layer is ordered by the
 * barycenter of its neighbours over a few sweeps, and layers become columns from left to right.
 * Edges are drawn as cubic curves between node sides.
 */

export interface GraphLayoutNode {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly layer: number;
}

export interface GraphLayoutEdge {
  readonly from: number;
  readonly to: number;
  /** SVG path data. */
  readonly path: string;
  /** True for an edge that points back to an earlier layer (part of a cycle) or to itself. */
  readonly back: boolean;
}

export interface GraphLayout {
  readonly nodes: readonly GraphLayoutNode[];
  readonly edges: readonly GraphLayoutEdge[];
  readonly width: number;
  readonly height: number;
}

export interface GraphLayoutOptions {
  readonly nodeHeight?: number;
  readonly layerGap?: number;
  readonly nodeGap?: number;
  readonly margin?: number;
  readonly sweeps?: number;
}

const r = (value: number) => Math.round(value * 10) / 10;

/** Lays out `widths.length` nodes (with the given widths) and the edges between them. */
export function layoutGraph(
  widths: readonly number[],
  edges: readonly { readonly from: number; readonly to: number }[],
  options: GraphLayoutOptions = {},
): GraphLayout {
  const count = widths.length;
  const nodeHeight = options.nodeHeight ?? 24;
  const layerGap = options.layerGap ?? 64;
  const nodeGap = options.nodeGap ?? 12;
  const margin = options.margin ?? 8;
  const sweeps = options.sweeps ?? 4;
  const valid = edges.filter(
    (edge) => edge.from >= 0 && edge.from < count && edge.to >= 0 && edge.to < count,
  );

  // Break cycles: an edge to a node on the current DFS path is a back edge.
  const outgoing: number[][] = Array.from({ length: count }, () => []);
  valid.forEach((edge, position) => {
    if (edge.from !== edge.to) {
      outgoing[edge.from]?.push(position);
    }
  });
  const state = new Uint8Array(count); // 0 new, 1 on path, 2 done
  const back = new Set<number>();
  for (let start = 0; start < count; start += 1) {
    if (state[start] !== 0) {
      continue;
    }
    const stack: { node: number; next: number }[] = [{ node: start, next: 0 }];
    state[start] = 1;
    while (stack.length > 0) {
      const top = stack[stack.length - 1] as { node: number; next: number };
      const list = outgoing[top.node] ?? [];
      if (top.next >= list.length) {
        state[top.node] = 2;
        stack.pop();
        continue;
      }
      const position = list[top.next] as number;
      top.next += 1;
      const target = valid[position]?.to ?? 0;
      if (state[target] === 1) {
        back.add(position);
      } else if (state[target] === 0) {
        state[target] = 1;
        stack.push({ node: target, next: 0 });
      }
    }
  }
  const forward = valid
    .map((edge, position) => ({ ...edge, position }))
    .filter((edge) => edge.from !== edge.to && !back.has(edge.position));

  // Longest-path layering over the acyclic forward edges (Kahn order).
  const indegree = new Uint32Array(count);
  const successors: number[][] = Array.from({ length: count }, () => []);
  const predecessors: number[][] = Array.from({ length: count }, () => []);
  for (const edge of forward) {
    indegree[edge.to] = (indegree[edge.to] ?? 0) + 1;
    successors[edge.from]?.push(edge.to);
    predecessors[edge.to]?.push(edge.from);
  }
  const layer = new Uint32Array(count);
  const queue: number[] = [];
  for (let node = 0; node < count; node += 1) {
    if (indegree[node] === 0) {
      queue.push(node);
    }
  }
  for (let head = 0; head < queue.length; head += 1) {
    const node = queue[head] as number;
    for (const next of successors[node] ?? []) {
      layer[next] = Math.max(layer[next] ?? 0, (layer[node] ?? 0) + 1);
      indegree[next] = (indegree[next] ?? 0) - 1;
      if (indegree[next] === 0) {
        queue.push(next);
      }
    }
  }
  const layerCount = count === 0 ? 0 : Math.max(...layer) + 1;
  const layers: number[][] = Array.from({ length: layerCount }, () => []);
  for (let node = 0; node < count; node += 1) {
    layers[layer[node] ?? 0]?.push(node);
  }

  // Order within layers by the barycenter of the neighbours in the adjacent layer.
  const order = new Float64Array(count);
  const renumber = (nodes: number[]) => nodes.forEach((node, position) => (order[node] = position));
  layers.forEach(renumber);
  const barycenter = (node: number, neighbours: readonly number[]) =>
    neighbours.length === 0
      ? (order[node] ?? 0)
      : neighbours.reduce((sum, other) => sum + (order[other] ?? 0), 0) / neighbours.length;
  for (let sweep = 0; sweep < sweeps; sweep += 1) {
    const down = sweep % 2 === 0;
    const sequence = down ? layers.slice(1) : layers.slice(0, -1).reverse();
    for (const nodes of sequence) {
      const keys = new Map(
        nodes.map((node) => [
          node,
          barycenter(node, down ? (predecessors[node] ?? []) : (successors[node] ?? [])),
        ]),
      );
      nodes.sort(
        (a, b) => (keys.get(a) ?? 0) - (keys.get(b) ?? 0) || (order[a] ?? 0) - (order[b] ?? 0),
      );
      renumber(nodes);
    }
  }

  // Coordinates: one column per layer, nodes stacked and centred vertically.
  const columnWidths = layers.map((nodes) =>
    Math.max(0, ...nodes.map((node) => widths[node] ?? 0)),
  );
  const columnHeights = layers.map(
    (nodes) => nodes.length * nodeHeight + Math.max(0, nodes.length - 1) * nodeGap,
  );
  const height = Math.max(0, ...columnHeights) + 2 * margin;
  const placed: GraphLayoutNode[] = new Array<GraphLayoutNode>(count);
  let x = margin;
  layers.forEach((nodes, index) => {
    let y = margin + (height - 2 * margin - (columnHeights[index] ?? 0)) / 2;
    for (const node of nodes) {
      placed[node] = { x, y, width: widths[node] ?? 0, height: nodeHeight, layer: index };
      y += nodeHeight + nodeGap;
    }
    x += (columnWidths[index] ?? 0) + layerGap;
  });
  const width = layerCount === 0 ? 2 * margin : x - layerGap + margin;

  const drawn: GraphLayoutEdge[] = valid.map((edge) => {
    const a = placed[edge.from] as GraphLayoutNode;
    const b = placed[edge.to] as GraphLayoutNode;
    if (edge.from === edge.to) {
      // A small loop above the node's right end.
      const sx = a.x + a.width - 12;
      const sy = a.y;
      return {
        from: edge.from,
        to: edge.to,
        back: true,
        path: `M${r(sx)},${r(sy)} C${r(sx)},${r(sy - 18)} ${r(sx + 22)},${r(sy - 18)} ${r(sx + 12)},${r(sy)}`,
      };
    }
    const isBack = b.layer <= a.layer;
    if (!isBack) {
      const sx = a.x + a.width;
      const sy = a.y + a.height / 2;
      const tx = b.x;
      const ty = b.y + b.height / 2;
      const bend = (tx - sx) / 2;
      return {
        from: edge.from,
        to: edge.to,
        back: false,
        path: `M${r(sx)},${r(sy)} C${r(sx + bend)},${r(sy)} ${r(tx - bend)},${r(ty)} ${r(tx)},${r(ty)}`,
      };
    }
    // Back edge: leave from the bottom of the source and enter the bottom of the target.
    const sx = a.x + a.width / 2;
    const sy = a.y + a.height;
    const tx = b.x + b.width / 2;
    const ty = b.y + b.height;
    const drop = Math.max(sy, ty) + layerGap / 2;
    return {
      from: edge.from,
      to: edge.to,
      back: true,
      path: `M${r(sx)},${r(sy)} C${r(sx)},${r(drop)} ${r(tx)},${r(drop)} ${r(tx)},${r(ty)}`,
    };
  });
  const lowest = drawn.some((edge) => edge.back) ? height + layerGap / 2 : height;
  return { nodes: placed, edges: drawn, width, height: lowest };
}
