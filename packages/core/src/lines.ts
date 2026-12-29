/** Line and column lookup for UTF-16 offsets. Lines end at LF; a preceding CR belongs to the line. */

export function computeLineStarts(source: string): Uint32Array {
  let count = 1;
  for (let i = source.indexOf('\n'); i >= 0; i = source.indexOf('\n', i + 1)) {
    count += 1;
  }
  const starts = new Uint32Array(count);
  let line = 1;
  for (let i = source.indexOf('\n'); i >= 0; i = source.indexOf('\n', i + 1)) {
    starts[line] = i + 1;
    line += 1;
  }
  return starts;
}

export interface LineColumn {
  /** 1-based line number. */
  readonly line: number;
  /** 1-based column in UTF-16 code units. */
  readonly column: number;
}

export function offsetToLineColumn(lineStarts: Uint32Array, offset: number): LineColumn {
  let lo = 0;
  let hi = lineStarts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >>> 1;
    if ((lineStarts[mid] ?? 0) <= offset) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  return { line: lo + 1, column: offset - (lineStarts[lo] ?? 0) + 1 };
}
