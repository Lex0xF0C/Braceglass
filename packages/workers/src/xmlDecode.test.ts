import { describe, expect, it } from 'vitest';
import { decodeXml } from './xmlDecode';

function bytes(...values: number[]): ArrayBuffer {
  return new Uint8Array(values).buffer;
}

function ascii(text: string): number[] {
  return Array.from(text, (c) => c.charCodeAt(0));
}

describe('decodeXml', () => {
  it('reads UTF-8 without a declaration', () => {
    const encoded = new TextEncoder().encode('<a>é</a>');
    expect(decodeXml(encoded.slice().buffer)).toEqual({
      ok: true,
      text: '<a>é</a>',
      encoding: 'utf-8',
    });
  });

  it('follows byte order marks', () => {
    expect(decodeXml(bytes(0xff, 0xfe, 0x3c, 0, 0x61, 0, 0x2f, 0, 0x3e, 0))).toMatchObject({
      ok: true,
      text: '<a/>',
      encoding: 'utf-16le',
    });
  });

  it('follows the encoding declaration', () => {
    // "<?xml version="1.0" encoding="Shift_JIS"?><a>" + あ (0x82 0xA0) + "</a>"
    const head = ascii('<?xml version="1.0" encoding="Shift_JIS"?><a>');
    const result = decodeXml(bytes(...head, 0x82, 0xa0, ...ascii('</a>')));
    expect(result).toMatchObject({ ok: true, encoding: 'shift_jis' });
    expect(result.ok && result.text.endsWith('<a>あ</a>')).toBe(true);
  });

  it('reports unknown encodings and invalid bytes', () => {
    expect(decodeXml(bytes(...ascii('<?xml version="1.0" encoding="x-unknown"?><a/>')))).toEqual({
      ok: false,
      encoding: 'x-unknown',
    });
    expect(decodeXml(bytes(0x3c, 0x61, 0x3e, 0xff, 0x3c, 0x2f, 0x61, 0x3e))).toEqual({
      ok: false,
      encoding: 'utf-8',
    });
  });
});
