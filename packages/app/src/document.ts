/**
 * Document policy that does not depend on the DOM: size tiers and format hints from file names.
 * The tier thresholds come from the M1 measurements in `docs/performance.md`.
 */

import type { FormatHint } from '@braceglass/core';

export type SizeTier = 'full' | 'large' | 'huge' | 'too-large';

/**
 * Upper bounds in UTF-16 code units (about bytes for ASCII-heavy JSON).
 * - `full`: editable editor with highlighting, live re-parsing, and inline diagnostics.
 * - `large`: read-only editor without highlighting; the tree leads.
 * - `huge`: no editor; tree, breadcrumb, statistics, and problems only.
 * - above `huge`: not opened, to protect the browser tab's memory.
 */
export const TIER_LIMITS = {
  full: 8 * 1024 * 1024,
  large: 48 * 1024 * 1024,
  huge: 128 * 1024 * 1024,
} as const;

export function tierForLength(length: number): SizeTier {
  if (length <= TIER_LIMITS.full) {
    return 'full';
  }
  if (length <= TIER_LIMITS.large) {
    return 'large';
  }
  if (length <= TIER_LIMITS.huge) {
    return 'huge';
  }
  return 'too-large';
}

/** Format hint from a file name's extension; unknown extensions detect JSON Lines automatically. */
export function formatHintForFileName(name: string): FormatHint {
  const lower = name.toLowerCase();
  if (lower.endsWith('.jsonl') || lower.endsWith('.ndjson')) {
    return 'jsonl';
  }
  if (lower.endsWith('.jsonc')) {
    return 'jsonc';
  }
  if (lower.endsWith('.json') || lower.endsWith('.geojson')) {
    return 'json';
  }
  return 'auto';
}

/** Debounce for re-parsing while typing, scaled with document size. */
export function reparseDelayMs(length: number): number {
  return length < 256 * 1024 ? 150 : length < 2 * 1024 * 1024 ? 400 : 900;
}
