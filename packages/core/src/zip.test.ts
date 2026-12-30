import { describe, expect, it } from 'vitest';
import { crc32, isSafeEntryName, readZip, utf8Encode, writeZip } from './zip';

const LIMITS = { maxEntries: 100, maxTotalSize: 1_000_000 };

function stored(name: string, text: string) {
  const data = utf8Encode(text);
  return {
    name,
    method: 0 as const,
    data,
    crc32: crc32(data),
    size: data.length,
    modified: new Date(2026, 11, 30, 9, 30, 0),
  };
}

describe('crc32', () => {
  it('matches the check value', () => {
    expect(crc32(utf8Encode('123456789'))).toBe(0xcbf43926);
    expect(crc32(new Uint8Array())).toBe(0);
  });
});

describe('utf8Encode', () => {
  it('encodes all lengths and replaces lone surrogates', () => {
    expect(Array.from(utf8Encode('aé日😀'))).toEqual([
      0x61, 0xc3, 0xa9, 0xe6, 0x97, 0xa5, 0xf0, 0x9f, 0x98, 0x80,
    ]);
    expect(Array.from(utf8Encode('\ud800'))).toEqual([0xef, 0xbf, 0xbd]);
  });
});

describe('writeZip and readZip', () => {
  it('round-trips stored entries with UTF-8 names', () => {
    const archive = writeZip([stored('a.json', '{"a":1}'), stored('schemas/日本.json', '{}')]);
    const result = readZip(archive, LIMITS);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.entries.map((entry) => entry.name)).toEqual(['a.json', 'schemas/日本.json']);
    const first = result.entries[0];
    expect(first?.method).toBe(0);
    expect(first && Array.from(first.data)).toEqual(Array.from(utf8Encode('{"a":1}')));
    expect(first?.crc32).toBe(crc32(utf8Encode('{"a":1}')));
  });

  it('writes the expected structure', () => {
    const archive = writeZip([stored('x', 'y')]);
    const view = new DataView(archive.buffer);
    expect(view.getUint32(0, true)).toBe(0x04034b50);
    expect(view.getUint16(6, true)).toBe(0x0800);
    expect(view.getUint32(archive.length - 22, true)).toBe(0x06054b50);
    expect(archive.length).toBe(30 + 1 + 1 + 46 + 1 + 22);
  });

  it('reports archives it cannot read safely', () => {
    expect(readZip(utf8Encode('not a zip'), LIMITS)).toEqual({ ok: false, code: 'not-zip' });
    expect(readZip(writeZip([stored('../x', 'y')]), LIMITS)).toMatchObject({
      ok: false,
      code: 'unsafe-name',
      name: '../x',
    });
    expect(
      readZip(writeZip([stored('a', 'y'), stored('b', 'y')]), { ...LIMITS, maxEntries: 1 }),
    ).toEqual({
      ok: false,
      code: 'too-many-entries',
    });
    expect(readZip(writeZip([stored('a', 'yyyy')]), { ...LIMITS, maxTotalSize: 3 })).toMatchObject({
      ok: false,
      code: 'too-large',
    });
    const encrypted = writeZip([stored('a', 'y')]);
    // Set the encryption flag in the central directory record.
    const central = encrypted.length - 22 - 46 - 1;
    new DataView(encrypted.buffer).setUint16(central + 8, 0x0801, true);
    expect(readZip(encrypted, LIMITS)).toMatchObject({ ok: false, code: 'encrypted' });
    const truncated = writeZip([stored('a', 'y')]).slice(10);
    expect(readZip(truncated, LIMITS)).toMatchObject({ ok: false, code: 'corrupt' });
  });

  it('skips directory entries', () => {
    const result = readZip(writeZip([stored('dir/', ''), stored('dir/a.json', '1')]), LIMITS);
    expect(result.ok && result.entries.map((entry) => entry.name)).toEqual(['dir/a.json']);
  });
});

describe('isSafeEntryName', () => {
  it('accepts relative paths only', () => {
    expect(isSafeEntryName('a/b.json')).toBe(true);
    expect(isSafeEntryName('dir/')).toBe(true);
    for (const name of ['', '/a', 'a/../b', 'a//b', 'C:x', 'a\\b', './a']) {
      expect(isSafeEntryName(name)).toBe(false);
    }
  });
});
