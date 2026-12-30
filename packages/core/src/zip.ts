/**
 * ZIP container reading and writing for project import and export (plan: M4 "Projects", ZIP).
 * Follows the PKWARE APPNOTE for the subset that browsers can produce and read without a library:
 * stored (method 0) and deflated (method 8) entries, UTF-8 names, no ZIP64, no encryption, one
 * disk. Compression itself is done by the caller (the browser's `CompressionStream`), so this module
 * stays synchronous and DOM-free.
 */

const LOCAL_SIGNATURE = 0x04034b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const END_SIGNATURE = 0x06054b50;
/** General purpose flag bit 11: names are UTF-8. */
const FLAG_UTF8 = 0x0800;

let crcTable: Uint32Array | null = null;

function table(): Uint32Array {
  if (crcTable) {
    return crcTable;
  }
  const result = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    result[n] = c >>> 0;
  }
  crcTable = result;
  return result;
}

/** CRC-32 (ISO 3309, as used by ZIP) of `data`. */
export function crc32(data: Uint8Array): number {
  const t = table();
  let crc = 0xffffffff;
  for (let k = 0; k < data.length; k += 1) {
    crc = (t[(crc ^ (data[k] ?? 0)) & 0xff] ?? 0) ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export interface ZipEntryInput {
  /** Path inside the archive, with `/` separators. */
  readonly name: string;
  /** 0 = stored, 8 = deflated. */
  readonly method: 0 | 8;
  /** Entry data as stored in the archive (deflated bytes for method 8). */
  readonly data: Uint8Array<ArrayBuffer>;
  /** CRC-32 and length of the uncompressed data. */
  readonly crc32: number;
  readonly size: number;
  readonly modified: Date;
}

function dosTime(date: Date): { time: number; date: number } {
  const year = Math.min(Math.max(date.getFullYear(), 1980), 2107);
  return {
    time: (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1),
    date: ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate(),
  };
}

/** UTF-8 bytes of `text` (lone surrogates become U+FFFD). */
export function utf8Encode(text: string): Uint8Array<ArrayBuffer> {
  const out: number[] = [];
  for (let k = 0; k < text.length; k += 1) {
    let code = text.charCodeAt(k);
    if (code >= 0xd800 && code <= 0xdbff) {
      const low = text.charCodeAt(k + 1);
      if (low >= 0xdc00 && low <= 0xdfff) {
        code = 0x10000 + ((code - 0xd800) << 10) + (low - 0xdc00);
        k += 1;
      } else {
        code = 0xfffd;
      }
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      code = 0xfffd;
    }
    if (code < 0x80) {
      out.push(code);
    } else if (code < 0x800) {
      out.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (code < 0x10000) {
      out.push(0xe0 | (code >> 12), 0x80 | ((code >> 6) & 0x3f), 0x80 | (code & 0x3f));
    } else {
      out.push(
        0xf0 | (code >> 18),
        0x80 | ((code >> 12) & 0x3f),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f),
      );
    }
  }
  return Uint8Array.from(out);
}

/** Decodes UTF-8 entry names; invalid sequences become U+FFFD. */
function utf8Decode(bytes: Uint8Array): string {
  let out = '';
  for (let k = 0; k < bytes.length;) {
    const b = bytes[k] ?? 0;
    const need = b < 0x80 ? 0 : b >= 0xf5 ? -1 : b >= 0xf0 ? 3 : b >= 0xe0 ? 2 : b >= 0xc2 ? 1 : -1;
    if (need < 0) {
      out += '\ufffd';
      k += 1;
      continue;
    }
    let code = need === 0 ? b : b & (0x3f >> need);
    let valid = true;
    for (let j = 1; j <= need; j += 1) {
      const next = bytes[k + j];
      if (next === undefined || (next & 0xc0) !== 0x80) {
        valid = false;
        break;
      }
      code = (code << 6) | (next & 0x3f);
    }
    if (!valid || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) {
      out += '\ufffd';
      k += 1;
      continue;
    }
    out += String.fromCodePoint(code);
    k += need + 1;
  }
  return out;
}

/** Builds a ZIP archive from prepared entries. */
export function writeZip(entries: readonly ZipEntryInput[]): Uint8Array<ArrayBuffer> {
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = utf8Encode(entry.name);
    const { time, date } = dosTime(entry.modified);
    const local = new Uint8Array(30 + name.length);
    const view = new DataView(local.buffer);
    view.setUint32(0, LOCAL_SIGNATURE, true);
    view.setUint16(4, 20, true);
    view.setUint16(6, FLAG_UTF8, true);
    view.setUint16(8, entry.method, true);
    view.setUint16(10, time, true);
    view.setUint16(12, date, true);
    view.setUint32(14, entry.crc32, true);
    view.setUint32(18, entry.data.length, true);
    view.setUint32(22, entry.size, true);
    view.setUint16(26, name.length, true);
    view.setUint16(28, 0, true);
    local.set(name, 30);

    const central = new Uint8Array(46 + name.length);
    const cview = new DataView(central.buffer);
    cview.setUint32(0, CENTRAL_SIGNATURE, true);
    cview.setUint16(4, 20, true);
    cview.setUint16(6, 20, true);
    cview.setUint16(8, FLAG_UTF8, true);
    cview.setUint16(10, entry.method, true);
    cview.setUint16(12, time, true);
    cview.setUint16(14, date, true);
    cview.setUint32(16, entry.crc32, true);
    cview.setUint32(20, entry.data.length, true);
    cview.setUint32(24, entry.size, true);
    cview.setUint16(28, name.length, true);
    cview.setUint32(42, offset, true);
    central.set(name, 46);

    locals.push(local, entry.data);
    centrals.push(central);
    offset += local.length + entry.data.length;
  }
  const centralSize = centrals.reduce((sum, part) => sum + part.length, 0);
  const end = new Uint8Array(22);
  const eview = new DataView(end.buffer);
  eview.setUint32(0, END_SIGNATURE, true);
  eview.setUint16(8, entries.length, true);
  eview.setUint16(10, entries.length, true);
  eview.setUint32(12, centralSize, true);
  eview.setUint32(16, offset, true);
  const out = new Uint8Array(offset + centralSize + end.length);
  let position = 0;
  for (const part of [...locals, ...centrals, end]) {
    out.set(part, position);
    position += part.length;
  }
  return out;
}

export interface ZipEntry {
  readonly name: string;
  readonly method: number;
  /** Entry data as stored (a view into the archive). */
  readonly data: Uint8Array<ArrayBuffer>;
  readonly crc32: number;
  /** Declared uncompressed length. */
  readonly size: number;
}

export type ZipErrorCode =
  | 'not-zip'
  | 'zip64'
  | 'multi-disk'
  | 'encrypted'
  | 'unsupported-method'
  | 'unsafe-name'
  | 'too-many-entries'
  | 'too-large'
  | 'corrupt';

export interface ReadZipOptions {
  readonly maxEntries: number;
  /** Largest total declared uncompressed size. */
  readonly maxTotalSize: number;
}

export type ReadZipResult =
  | { readonly ok: true; readonly entries: readonly ZipEntry[] }
  | { readonly ok: false; readonly code: ZipErrorCode; readonly name?: string };

/** True for relative paths without `..`, empty segments, drive letters, or backslashes. */
export function isSafeEntryName(name: string): boolean {
  if (name === '' || name.startsWith('/') || name.includes('\\') || /^[A-Za-z]:/.test(name)) {
    return false;
  }
  // A trailing slash marks a directory entry; other segments must be real names.
  const segments = name.endsWith('/') ? name.slice(0, -1).split('/') : name.split('/');
  return segments.every((segment) => segment !== '' && segment !== '.' && segment !== '..');
}

/**
 * Lists the entries of a ZIP archive from its central directory. Directory entries are left out.
 * Data is not decompressed; callers check `size` and `crc32` after decompressing.
 */
export function readZip(bytes: Uint8Array<ArrayBuffer>, options: ReadZipOptions): ReadZipResult {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // The end record is in the last 22 + 65535 bytes (its comment is at most 65535 bytes).
  let end = -1;
  for (let k = bytes.length - 22; k >= Math.max(0, bytes.length - 22 - 0xffff); k -= 1) {
    if (view.getUint32(k, true) === END_SIGNATURE) {
      end = k;
      break;
    }
  }
  if (end < 0) {
    return { ok: false, code: 'not-zip' };
  }
  const disk = view.getUint16(end + 4, true);
  const centralDisk = view.getUint16(end + 6, true);
  const count = view.getUint16(end + 10, true);
  const centralSize = view.getUint32(end + 12, true);
  const centralOffset = view.getUint32(end + 16, true);
  if (count === 0xffff || centralSize === 0xffffffff || centralOffset === 0xffffffff) {
    return { ok: false, code: 'zip64' };
  }
  if (disk !== 0 || centralDisk !== 0 || view.getUint16(end + 8, true) !== count) {
    return { ok: false, code: 'multi-disk' };
  }
  if (count > options.maxEntries) {
    return { ok: false, code: 'too-many-entries' };
  }
  if (centralOffset + centralSize > end) {
    return { ok: false, code: 'corrupt' };
  }
  const entries: ZipEntry[] = [];
  let total = 0;
  let position = centralOffset;
  for (let k = 0; k < count; k += 1) {
    if (position + 46 > end || view.getUint32(position, true) !== CENTRAL_SIGNATURE) {
      return { ok: false, code: 'corrupt' };
    }
    const flags = view.getUint16(position + 8, true);
    const method = view.getUint16(position + 10, true);
    const crc = view.getUint32(position + 16, true);
    const compressed = view.getUint32(position + 20, true);
    const size = view.getUint32(position + 24, true);
    const nameLength = view.getUint16(position + 28, true);
    const extraLength = view.getUint16(position + 30, true);
    const commentLength = view.getUint16(position + 32, true);
    const localOffset = view.getUint32(position + 42, true);
    if (position + 46 + nameLength > end) {
      return { ok: false, code: 'corrupt' };
    }
    const name = utf8Decode(bytes.subarray(position + 46, position + 46 + nameLength));
    position += 46 + nameLength + extraLength + commentLength;
    if (compressed === 0xffffffff || size === 0xffffffff || localOffset === 0xffffffff) {
      return { ok: false, code: 'zip64', name };
    }
    if (!isSafeEntryName(name)) {
      return { ok: false, code: 'unsafe-name', name };
    }
    if (name.endsWith('/')) {
      continue;
    }
    if (flags & 0x1) {
      return { ok: false, code: 'encrypted', name };
    }
    if (method !== 0 && method !== 8) {
      return { ok: false, code: 'unsupported-method', name };
    }
    if (method === 0 && compressed !== size) {
      return { ok: false, code: 'corrupt', name };
    }
    total += size;
    if (total > options.maxTotalSize) {
      return { ok: false, code: 'too-large', name };
    }
    if (localOffset + 30 > centralOffset || view.getUint32(localOffset, true) !== LOCAL_SIGNATURE) {
      return { ok: false, code: 'corrupt', name };
    }
    const dataStart =
      localOffset +
      30 +
      view.getUint16(localOffset + 26, true) +
      view.getUint16(localOffset + 28, true);
    if (dataStart + compressed > centralOffset) {
      return { ok: false, code: 'corrupt', name };
    }
    entries.push({
      name,
      method,
      data: bytes.subarray(dataStart, dataStart + compressed),
      crc32: crc,
      size,
    });
  }
  return { ok: true, entries };
}
