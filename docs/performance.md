# Performance measurements (M1)

M1 is done when processing time and memory are measured on large real data and the size-tier thresholds are set (`docs/IMPLEMENTATION_PLAN.md`). This page records the measurements and the thresholds chosen from them. Re-measure when the parser, the worker protocol, or the editor setup changes.

## Parser and index on real data (Node.js)

The document worker runs `analyzeJson` and `computeStats` from `packages/core`. They were measured directly in Node.js 22.24 (V8, the engine Chromium uses) on a 4-core Intel Xeon at 2.1 GHz, one run each, 2026-12-29. "Retained" is the memory still held after garbage collection: the decoded text plus the index (and the worker's other state is small next to it).

| Data (real, public)                                                        | Size    | Values       | Parse  | Statistics | Retained | `JSON.parse` (for scale) |
| -------------------------------------------------------------------------- | ------- | ------------ | ------ | ---------- | -------- | ------------------------ |
| Natural Earth `ne_10m_admin_0_countries.geojson` (public domain)           | 12.7 MB | 1.70 million | 0.30 s | 0.11 s     | 139 MB   | 0.11 s                   |
| Natural Earth `ne_10m_populated_places.geojson` (public domain)            | 18.5 MB | 1.10 million | 0.28 s | 0.10 s     | 181 MB   | 0.19 s                   |
| San Francisco city lots `citylots.json` (from `zemirco/sf-city-lots-json`) | 181 MB  | 13.8 million | 2.6 s  | 1.1 s      | 1,051 MB | 1.7 s                    |

Sources: [nvkelso/natural-earth-vector](https://github.com/nvkelso/natural-earth-vector) at commit `ca96624` (`geojson/`), and [zemirco/sf-city-lots-json](https://github.com/zemirco/sf-city-lots-json). The files are not part of this repository.

Observations:

- Time grows with the number of values, at roughly 5 to 6 million values per second on this machine. `JSON.parse` is faster but keeps no offsets, duplicate keys, or raw numbers.
- Memory is dominated by the number of values (the index uses about 41 bytes per value) plus the text (one or two bytes per character, depending on whether the text has characters beyond Latin-1). Coordinate-heavy GeoJSON has many small values, so it is the expensive case.
- An earlier version took 0.59 s and retained 241 MB for the countries file; checking number precision on character codes instead of with regular expressions, and copying the index into exact-size arrays after parsing, halved both.

## In the browser (CI)

The `e2e` job runs `tests/e2e/perf.spec.ts` in headless Chromium on a GitHub-hosted runner. It generates GeoJSON-like documents (polygon rings and properties, the shape of the real data above), opens them through the file picker, and measures the time until the tree shows the root, the parse time reported by the worker, the time to expand the features array and jump to its last item, and the main thread's JavaScript heap. Each result is printed as a notice on the CI run.

Run of 2026-12-29 (CI run for PR #5, `ubuntu-latest`, Chromium from Playwright 1.65.1):

| Tier    | Size   | Open until the tree shows | Worker parse | Expand features and press End | Main-thread heap |
| ------- | ------ | ------------------------- | ------------ | ----------------------------- | ---------------- |
| `full`  | 7 MB   | 0.36 s                    | 0.16 s       | 0.12 s                        | 15 MB            |
| `large` | 40 MB  | 1.35 s                    | 0.70 s       | 0.12 s                        | 51 MB            |
| `huge`  | 110 MB | 2.85 s                    | 1.88 s       | 0.12 s                        | 10 MB            |

The main thread stays small because the index lives in the worker; for the `huge` tier the main thread does not hold the text at all. Moving through the tree costs the same at every size, because the worker returns only the rows on screen. The browser cannot report a worker's memory to the page without cross-origin isolation, which GitHub Pages cannot enable, so worker memory comes from the Node.js measurements above.

## Thresholds

| Tier        | Limit (UTF-16 code units, about bytes) | Behavior                                                   | Why this limit                                                                                                                                                                            |
| ----------- | -------------------------------------- | ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `full`      | 8 MiB                                  | Editable, highlighted, live re-parsing, inline diagnostics | A full re-parse of 8 MB takes about 0.2 s, so re-parsing after a typing pause (up to 0.9 s debounce) stays interactive, and highlighting plus lint markers stay smooth in CodeMirror.     |
| `large`     | 48 MiB                                 | Read-only editor without highlighting; tree leads          | Parsing stays around 1 s and the editor still scrolls, but re-parsing on every edit and token highlighting would make typing lag.                                                         |
| `huge`      | 128 MiB                                | No editor; tree, breadcrumb, problems, statistics          | The worker holds about 0.75 GB for coordinate-heavy data of this size (extrapolated from the city lots file); beyond that a browser tab risks running out of memory on ordinary machines. |
| `too-large` | above 128 MiB                          | Not opened (the file is not read)                          | The 181 MB city lots file needs about 1 GB in the worker; it is refused with a message that names the limit.                                                                              |

The tier is chosen from the file size before reading. Text pasted or typed into the editor stays in the `full` tier.
