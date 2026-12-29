import { describe, expect, it } from 'vitest';
import { formatHintForFileName, reparseDelayMs, tierForLength, TIER_LIMITS } from './document';

describe('size tiers', () => {
  it('assigns tiers at the inclusive limits', () => {
    expect(tierForLength(0)).toBe('full');
    expect(tierForLength(TIER_LIMITS.full)).toBe('full');
    expect(tierForLength(TIER_LIMITS.full + 1)).toBe('large');
    expect(tierForLength(TIER_LIMITS.large)).toBe('large');
    expect(tierForLength(TIER_LIMITS.large + 1)).toBe('huge');
    expect(tierForLength(TIER_LIMITS.huge)).toBe('huge');
    expect(tierForLength(TIER_LIMITS.huge + 1)).toBe('too-large');
  });

  it('waits longer before re-parsing larger documents', () => {
    expect(reparseDelayMs(1000)).toBeLessThan(reparseDelayMs(1024 * 1024));
    expect(reparseDelayMs(1024 * 1024)).toBeLessThan(reparseDelayMs(4 * 1024 * 1024));
  });
});

describe('format hints from file names', () => {
  it('maps known extensions and detects everything else', () => {
    expect(formatHintForFileName('a.JSONL')).toBe('jsonl');
    expect(formatHintForFileName('a.ndjson')).toBe('jsonl');
    expect(formatHintForFileName('settings.jsonc')).toBe('jsonc');
    expect(formatHintForFileName('map.geojson')).toBe('json');
    expect(formatHintForFileName('data.json')).toBe('json');
    expect(formatHintForFileName('export.txt')).toBe('auto');
  });
});
