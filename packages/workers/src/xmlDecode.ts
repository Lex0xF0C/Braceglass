/**
 * Decodes XML bytes with the encoding that the byte order mark or the XML declaration names
 * (XML 1.0 Appendix F), falling back to UTF-8. Labels are WHATWG Encoding labels, so Shift_JIS,
 * EUC-JP, ISO-8859-1, and the other encodings that browsers know are read as declared.
 */

export type XmlDecodeResult =
  | { readonly ok: true; readonly text: string; readonly encoding: string }
  | { readonly ok: false; readonly encoding: string };

const DECLARATION = /^<\?xml\s[^>]*?encoding\s*=\s*["']([A-Za-z][A-Za-z0-9._-]*)["']/;

export function decodeXml(bytes: ArrayBuffer): XmlDecodeResult {
  const view = new Uint8Array(bytes);
  if (view[0] === 0xef && view[1] === 0xbb && view[2] === 0xbf) {
    return decodeAs(bytes, 'utf-8');
  }
  if (view[0] === 0xff && view[1] === 0xfe) {
    return decodeAs(bytes, 'utf-16le');
  }
  if (view[0] === 0xfe && view[1] === 0xff) {
    return decodeAs(bytes, 'utf-16be');
  }
  // The declaration is ASCII in every encoding that can be detected without a byte order mark.
  let head = '';
  for (let k = 0; k < Math.min(view.length, 512); k += 1) {
    head += String.fromCharCode(view[k] ?? 0);
  }
  const declared = DECLARATION.exec(head)?.[1];
  return decodeAs(bytes, declared ?? 'utf-8');
}

function decodeAs(bytes: ArrayBuffer, label: string): XmlDecodeResult {
  let decoder: TextDecoder;
  try {
    decoder = new TextDecoder(label, { fatal: true });
  } catch {
    return { ok: false, encoding: label };
  }
  try {
    return { ok: true, text: decoder.decode(bytes), encoding: decoder.encoding };
  } catch {
    return { ok: false, encoding: decoder.encoding };
  }
}
