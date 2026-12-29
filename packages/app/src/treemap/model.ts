/**
 * Treemap drawing model shared by the on-screen SVG, the SVG export, and the PNG export. The
 * layout itself comes from `@braceglass/viz`.
 */

import { NodeKind, type SizeNode } from '@braceglass/core';
import { layoutTreemap, type TreemapCell } from '@braceglass/viz';

export type TreemapKind = 'object' | 'array' | 'string' | 'number' | 'boolean' | 'null' | 'others';

export interface TreemapItem {
  /** Pointer of the value, or null for the group of children left out. */
  readonly pointer: string | null;
  readonly label: string;
  readonly kind: TreemapKind;
  readonly bytes: number;
  /** Children in the source (for containers), whether or not they are listed. */
  readonly childCount: number;
  readonly children: readonly TreemapItem[];
}

export const TREEMAP_WIDTH = 960;
export const TREEMAP_HEIGHT = 480;
export const TREEMAP_HEADER = 16;
export const FONT_SIZE = 11;

/** Fill colors for exported images (the screen uses CSS variables for light and dark mode). */
export const EXPORT_FILL: Readonly<Record<TreemapKind, string>> = {
  object: '#dbeafe',
  array: '#dcfce7',
  string: '#fef3c7',
  number: '#ffe4e6',
  boolean: '#ede9fe',
  null: '#f3f4f6',
  others: '#e5e7eb',
};
export const EXPORT_STROKE = '#4b5563';
export const EXPORT_TEXT = '#111827';

export function kindOf(kind: NodeKind): TreemapKind {
  switch (kind) {
    case NodeKind.Object:
      return 'object';
    case NodeKind.Array:
      return 'array';
    case NodeKind.String:
      return 'string';
    case NodeKind.Number:
      return 'number';
    case NodeKind.True:
    case NodeKind.False:
      return 'boolean';
    default:
      return 'null';
  }
}

export interface TreemapLabels {
  readonly root: string;
  readonly others: (count: number) => string;
}

/** Converts the worker's size tree into drawable items, adding a group for children left out. */
export function toTreemapItem(node: SizeNode, labels: TreemapLabels, isRoot = true): TreemapItem {
  const children: TreemapItem[] = node.children.map((child) => toTreemapItem(child, labels, false));
  if (node.others && node.others.count > 0) {
    children.push({
      pointer: null,
      label: labels.others(node.others.count),
      kind: 'others',
      bytes: node.others.bytes,
      childCount: 0,
      children: [],
    });
  }
  let label: string;
  if (isRoot) {
    label = node.pointer === '' ? labels.root : node.pointer;
  } else if (node.key !== null) {
    label = node.key === '' ? '""' : node.key;
  } else {
    label = `[${node.index ?? 0}]`;
  }
  return {
    pointer: node.pointer,
    label,
    kind: kindOf(node.kind),
    bytes: node.bytes,
    childCount: node.childCount,
    children,
  };
}

export function layoutItems(root: TreemapItem): TreemapCell<TreemapItem>[] {
  return layoutTreemap(
    root,
    (item) => item.bytes,
    (item) => item.children,
    { x: 0, y: 0, width: TREEMAP_WIDTH, height: TREEMAP_HEIGHT },
    { header: TREEMAP_HEADER, padding: 2, minCell: 28 },
  );
}

/** Approximate text width: wide (CJK and similar) characters count double. */
function textUnits(text: string): number {
  let units = 0;
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    units += code >= 0x1100 && (code <= 0x115f || code >= 0x2e80) ? 2 : 1;
  }
  return units;
}

/** Shortens `text` to fit `width` pixels at the label font size, or returns '' when nothing fits. */
export function fitText(text: string, width: number): string {
  const unit = FONT_SIZE * 0.6;
  const room = Math.floor((width - 6) / unit);
  if (room < 2) {
    return '';
  }
  if (textUnits(text) <= room) {
    return text;
  }
  let out = '';
  let used = 0;
  for (const char of text) {
    const step = textUnits(char);
    if (used + step > room - 1) {
      break;
    }
    out += char;
    used += step;
  }
  return out === '' ? '' : `${out}…`;
}

/** Label lines drawn in a cell: the name, then (when there is room) the size. */
export function cellLines(
  cell: TreemapCell<TreemapItem>,
  size: string,
): { readonly text: string; readonly x: number; readonly y: number }[] {
  const { rect } = cell;
  if (rect.height < FONT_SIZE + 4) {
    return [];
  }
  const x = rect.x + 3;
  if (cell.nested) {
    const text = fitText(`${cell.item.label}  ${size}`, rect.width);
    return text ? [{ text, x, y: rect.y + FONT_SIZE + 2 }] : [];
  }
  const lines: { text: string; x: number; y: number }[] = [];
  const name = fitText(cell.item.label, rect.width);
  if (name) {
    lines.push({ text: name, x, y: rect.y + FONT_SIZE + 2 });
  }
  if (name && rect.height >= 2 * FONT_SIZE + 8) {
    const sizeText = fitText(size, rect.width);
    if (sizeText) {
      lines.push({ text: sizeText, x, y: rect.y + 2 * FONT_SIZE + 5 });
    }
  }
  return lines;
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const round = (value: number) => Math.round(value * 100) / 100;

/** A standalone SVG file of the treemap, with fixed colors. */
export function treemapSvg(
  cells: readonly TreemapCell<TreemapItem>[],
  title: string,
  sizeOf: (bytes: number) => string,
): string {
  const parts = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${TREEMAP_WIDTH}" height="${TREEMAP_HEIGHT}" viewBox="0 0 ${TREEMAP_WIDTH} ${TREEMAP_HEIGHT}" font-family="system-ui, sans-serif" font-size="${FONT_SIZE}">`,
    `<title>${escapeXml(title)}</title>`,
    `<rect width="${TREEMAP_WIDTH}" height="${TREEMAP_HEIGHT}" fill="#ffffff"/>`,
  ];
  for (const cell of cells) {
    const { rect } = cell;
    parts.push(
      `<rect x="${round(rect.x)}" y="${round(rect.y)}" width="${round(rect.width)}" height="${round(rect.height)}" fill="${EXPORT_FILL[cell.item.kind]}" stroke="${EXPORT_STROKE}" stroke-width="1"/>`,
    );
    for (const line of cellLines(cell, sizeOf(cell.item.bytes))) {
      parts.push(
        `<text x="${round(line.x)}" y="${round(line.y)}" fill="${EXPORT_TEXT}">${escapeXml(line.text)}</text>`,
      );
    }
  }
  parts.push('</svg>');
  return `${parts.join('\n')}\n`;
}

/** Draws the treemap on a 2D canvas context of `scale` times the treemap size. */
export function drawTreemap(
  context: CanvasRenderingContext2D,
  cells: readonly TreemapCell<TreemapItem>[],
  sizeOf: (bytes: number) => string,
  scale: number,
): void {
  context.setTransform(scale, 0, 0, scale, 0, 0);
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, TREEMAP_WIDTH, TREEMAP_HEIGHT);
  context.lineWidth = 1;
  context.font = `${FONT_SIZE}px system-ui, sans-serif`;
  context.textBaseline = 'alphabetic';
  for (const cell of cells) {
    const { rect } = cell;
    context.fillStyle = EXPORT_FILL[cell.item.kind];
    context.fillRect(rect.x, rect.y, rect.width, rect.height);
    context.strokeStyle = EXPORT_STROKE;
    context.strokeRect(
      rect.x + 0.5,
      rect.y + 0.5,
      Math.max(0, rect.width - 1),
      Math.max(0, rect.height - 1),
    );
    context.fillStyle = EXPORT_TEXT;
    for (const line of cellLines(cell, sizeOf(cell.item.bytes))) {
      context.fillText(line.text, line.x, line.y);
    }
  }
}
