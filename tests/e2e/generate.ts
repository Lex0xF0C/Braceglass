import { Buffer } from 'node:buffer';
import { closeSync, openSync, writeSync } from 'node:fs';

/**
 * Writes a GeoJSON-like document of about `targetBytes` (features with polygon rings and
 * properties), the shape of the real data measured in `docs/performance.md`. Synthetic, so it
 * carries no third-party data.
 */
export function writeGeoJsonLike(path: string, targetBytes: number): number {
  const fd = openSync(path, 'w');
  let written = 0;
  const write = (text: string) => {
    written += Buffer.byteLength(text);
    writeSync(fd, text);
  };
  write('{"type":"FeatureCollection","features":[\n');
  let id = 0;
  while (written < targetBytes - 2048) {
    const ring: string[] = [];
    for (let k = 0; k < 40; k += 1) {
      const angle = (k / 40) * Math.PI * 2;
      ring.push(
        `[${(139.7 + Math.cos(angle) * 0.01 + id * 1e-5).toFixed(7)},${(35.6 + Math.sin(angle) * 0.01).toFixed(7)}]`,
      );
    }
    const feature =
      `${id === 0 ? '' : ',\n'}{"type":"Feature","id":${id},` +
      `"properties":{"name":"Parcel ${id}","block":"${id % 997}","area":${(id * 1.37).toFixed(2)},"active":${id % 3 === 0}},` +
      `"geometry":{"type":"Polygon","coordinates":[[${ring.join(',')}]]}}`;
    write(feature);
    id += 1;
  }
  write('\n]}\n');
  closeSync(fd);
  return written;
}
