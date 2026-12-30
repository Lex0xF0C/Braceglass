/**
 * Project ZIP export and import (plan: M4 "Projects", ZIP). The archive format and the ZIP
 * structure live in `packages/core`; this module compresses and decompresses with the browser's
 * `CompressionStream` / `DecompressionStream` (raw DEFLATE) and checks sizes and CRCs.
 */

import {
  crc32,
  projectArchiveFiles,
  projectFromFiles,
  readZip,
  utf8Encode,
  writeZip,
  type Project,
  type ZipEntry,
  type ZipEntryInput,
  type ZipErrorCode,
} from '@braceglass/core';

/** Entries read from an archive at most. */
export const MAX_ARCHIVE_ENTRIES = 500;
/** Largest total uncompressed size of an archive. */
export const MAX_ARCHIVE_SIZE = 128 * 1024 * 1024;

export type ImportOutcome =
  | { readonly ok: true; readonly project: Project; readonly skipped: readonly string[] }
  | {
      readonly ok: false;
      readonly code: ZipErrorCode | 'invalid-manifest' | 'empty' | 'crc' | 'deflate';
      readonly name?: string;
    };

async function pump(
  data: Uint8Array<ArrayBuffer>,
  transform: CompressionStream | DecompressionStream,
  limit: number,
): Promise<Uint8Array<ArrayBuffer> | null> {
  const writer = transform.writable.getWriter();
  void writer
    .write(data)
    .then(() => writer.close())
    .catch(() => undefined);
  const reader = transform.readable.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    length += value.length;
    if (length > limit) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(length);
  let position = 0;
  for (const chunk of chunks) {
    out.set(chunk, position);
    position += chunk.length;
  }
  return out;
}

const canDeflate = typeof CompressionStream === 'function';

/** Writes the project as a ZIP archive (deflated where the browser supports it). */
export async function exportProjectZip(project: Project): Promise<Blob> {
  const modified = new Date();
  const entries: ZipEntryInput[] = [];
  for (const file of projectArchiveFiles(project)) {
    const raw = utf8Encode(file.text);
    let data = raw;
    let method: 0 | 8 = 0;
    if (canDeflate && raw.length > 0) {
      const deflated = await pump(
        raw,
        new CompressionStream('deflate-raw'),
        Number.MAX_SAFE_INTEGER,
      );
      if (deflated && deflated.length < raw.length) {
        data = deflated;
        method = 8;
      }
    }
    entries.push({ name: file.path, method, data, crc32: crc32(raw), size: raw.length, modified });
  }
  return new Blob([writeZip(entries)], { type: 'application/zip' });
}

async function inflate(entry: ZipEntry): Promise<Uint8Array<ArrayBuffer> | null> {
  if (entry.method === 0) {
    return entry.data;
  }
  if (typeof DecompressionStream !== 'function') {
    return null;
  }
  try {
    return await pump(entry.data, new DecompressionStream('deflate-raw'), entry.size);
  } catch {
    return null;
  }
}

/** Reads a project from a ZIP archive. */
export async function importProjectZip(
  bytes: ArrayBuffer,
  fallbackName: string,
): Promise<ImportOutcome> {
  const listing = readZip(new Uint8Array(bytes), {
    maxEntries: MAX_ARCHIVE_ENTRIES,
    maxTotalSize: MAX_ARCHIVE_SIZE,
  });
  if (!listing.ok) {
    return listing;
  }
  const decoder = new TextDecoder('utf-8', { ignoreBOM: true });
  const files: { path: string; text: string }[] = [];
  for (const entry of listing.entries) {
    const data = await inflate(entry);
    if (!data || data.length !== entry.size) {
      return { ok: false, code: 'deflate', name: entry.name };
    }
    if (crc32(data) !== entry.crc32) {
      return { ok: false, code: 'crc', name: entry.name };
    }
    files.push({ path: entry.name, text: decoder.decode(data) });
  }
  return projectFromFiles(files, fallbackName);
}
