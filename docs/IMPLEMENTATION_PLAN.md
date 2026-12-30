# Braceglass Implementation Plan

English summary of the maintainer's plan (Japanese original: "Braceglass 実装計画", 2026-12-21, updated 2026-12-22). This file is the source of truth for agents working in this repository.

## Decision

Braceglass is built as a **separate repository**, a sister app of [XMLens](https://github.com/Lex0xF0C/XMLens), not as an XMLens extension. Reasons:

1. XMLens deferred "CSV import and CSAF/JSON" on 2026-12-05 and focuses on XML/XSD work.
2. Little code is shareable: XMLens `core` and `viz` are XML-shaped. Layout math, build and check scripts, and the editor shell are what carry over.
3. Keeping JSON libraries out of XMLens protects both apps' bundle budgets and keeps each `AGENTS.md` short.
4. A monorepo would change the XMLens repository layout and workflow first.

Shared parts start as copies. If the same fix has to be made in both projects more than three times, extract a shared package. XML ↔ JSON conversion lives in Braceglass; XMLens links to it.

## Priorities

P0 = first release scope ("open, read, see the structure"), P1 = completes v1, P2 = after v1, P3 = later.

| Feature                     | Priority | Notes                                                                                                                             |
| --------------------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Open and paste              | P0       | File picker, drag and drop, paste. JSON, JSONC, JSON Lines. UTF-8; BOM gives a warning.                                           |
| Editor                      | P0       | CodeMirror 6: syntax error location, format, minify, sort keys.                                                                   |
| Strict checks               | P0       | Duplicate keys, integers beyond 2^53, lone surrogates, trailing commas (RFC 8259, RFC 7493 I-JSON).                               |
| Tree view                   | P0       | ARIA tree, lazy expansion, virtual scrolling, caret sync with the editor.                                                         |
| Breadcrumb and JSON Pointer | P0       | Show and copy the JSON Pointer (RFC 6901) and JSONPath at the caret.                                                              |
| Statistics                  | P0       | Counts per type, maximum depth, key frequency, array lengths, largest subtrees.                                                   |
| Size tiers for large files  | P0       | Parse in a worker; above the limit the editor becomes read-only and the tree leads.                                               |
| Shape summary               | P1       | Key presence rates and type mixes across objects in an array.                                                                     |
| JSONPath query              | P1       | RFC 9535; highlight results and list them as pointers.                                                                            |
| JSON Schema validation      | P1       | 2020-12, 2019-09, draft-07, draft-04. Click an error to jump. Schemas loaded by the user; `$ref` resolved only among local files. |
| Treemap                     | P1       | Area = subtree byte size; SVG and PNG export.                                                                                     |
| Structural diff             | P1       | Compare two documents by pointer; match array items by key; export JSON Patch (RFC 6902).                                         |
| Table view                  | P1       | Arrays of objects as a table; CSV export.                                                                                         |
| Schema reading              | P1       | `$ref` graph, definitions list, required-property table.                                                                          |
| XML ↔ JSON conversion       | P2       | Default: W3C XPath Functions 3.1 XML representation of JSON (lossless). Other mappings named explicitly.                          |
| Domain profiles             | P2       | CSAF 2.x, SARIF, CycloneDX, SPDX. Bundle schemas only after redistribution terms are verified.                                    |
| Schema inference            | P2       | Draft a JSON Schema from samples.                                                                                                 |
| Projects                    | P2       | Multiple files, document–schema mapping, IndexedDB, ZIP import/export.                                                            |
| JSON5 input                 | P2       | For configuration files.                                                                                                          |
| Other formats               | P3       | YAML / TOML conversion, jq-like transforms, JSON-LD expansion.                                                                    |

## Architecture

Packages mirror XMLens, with `schema` in place of `project`: `core` (DOM-free parse with offsets, pointer, stats, shape, diff), `schema` (JSON Schema adapter, `$ref` graph), `workers` (typed RPC), `viz` (layout math), `app` (UI). Every location in a document is addressed by a JSON Pointer, shared by the editor, tree, validation errors, and diff. The UI holds only summaries and pointers returned by workers; it never expands a huge document on the main thread.

GitHub Pages constraints:

- Static hosting only; `base: './'` for the `/Braceglass/` sub-path.
- No response headers: no COOP/COEP, so no `SharedArrayBuffer`; CSP via `<meta>`, as in XMLens.
- No remote `$ref` fetching: resolve through a `$id` → loaded-file table.
- No `unsafe-eval`: code-generating validators and query engines are excluded.
- File System Access API is Chromium-only; other browsers use file pickers and ZIP.
- Offline support with a service worker after the first visit, as in XMLens.

## Dependencies

| Library                                                      | License               | Role                                                   | Decision                                                                                                  |
| ------------------------------------------------------------ | --------------------- | ------------------------------------------------------ | --------------------------------------------------------------------------------------------------------- |
| preact (+ @preact/signals)                                   | MIT                   | UI                                                     | Adopted (same version as XMLens)                                                                          |
| CodeMirror 6 (state, view, commands, language, lint, search) | MIT                   | Editor                                                 | Adopted in M1; JSON highlighting by a stream tokenizer, so `@codemirror/lang-json` is not used (ADR-0004) |
| Own parser (`packages/core`, ADR-0003)                       | MIT (this repository) | Parsing with offsets, JSONC, JSON Lines, strict checks | Adopted in M1 instead of jsonc-parser                                                                     |
| jsonc-parser, @humanwhocodes/momoa                           | MIT, Apache-2.0       | Tolerant parsing / AST with positions                  | Not used (ADR-0003)                                                                                       |
| @cfworker/json-schema                                        | MIT                   | JSON Schema validation (draft-04 to 2020-12)           | Adopted in M2 (4.2.0): no eval, no runtime dependencies (ADR-0006)                                        |
| @hyperjump/json-schema                                       | MIT                   | Validation and linting                                 | Not used: compared in ADR-0006 (7 runtime dependencies, fetches unregistered references)                  |
| ajv                                                          | MIT                   | Validation                                             | Excluded: `new Function` conflicts with the CSP                                                           |
| json-p3                                                      | MIT                   | JSONPath (RFC 9535), Pointer, Patch                    | Not used: own engine over the parse index (ADR-0005)                                                      |
| jsondiffpatch                                                | MIT                   | Structural diff                                        | Not used: own pointer-based diff and JSON Patch (ADR-0007)                                                |
| Own XML parser and ZIP reader/writer (`packages/core`)       | MIT (this repository) | XML ↔ JSON conversion, project archives                | Adopted in M4 (ADR-0008); compression through the browser's `CompressionStream`                           |

Published versions and gzipped sizes are checked with `npm view` and a trial build before each dependency is added; anything above 100 KB gzipped is held for review.

## Milestones

Each milestone ends when its completion condition is met; there are no dates.

- **M0 Foundation:** port build, CSP, CI, license / i18n / changelog checks, and Pages deployment from XMLens; write `AGENTS.md` and ADR-0001. Done when `npm run check` passes and an empty screen loads under the sub-path.
- **M1 Open and read (P0):** parsing with offsets, editor, strict checks, tree view, pointer breadcrumb, statistics, size tiers and workers, offline support. Done when processing time and memory are measured on large real data and the tier thresholds are set. Measurements and thresholds: [`docs/performance.md`](./performance.md).
- **M2 Investigate (P1, first half):** JSONPath, JSON Schema validation, shape summary; compare @cfworker and @hyperjump on the official test suite and record it in an ADR. Done when RFC 9535 compliance-suite and JSON-Schema-Test-Suite results are published.
- **M3 See and compare (P1, second half):** treemap, structural diff and JSON Patch, table view and CSV, schema reference graph; table alternatives for every chart; E2E and axe in English and Japanese. Done when all P1 features work by keyboard in both languages. The end-to-end tests (`tests/e2e/app.spec.ts`) check every P1 feature by keyboard and in English and Japanese, with axe, in Chromium, Firefox, and WebKit.
- **v1 release:** confirm the name, finish README (en/ja) and About. Status (2026-12-30): README (en/ja) has privacy and storage, browsers, and known limits; the About box lists storage, formats, standards, profiles, size limits, and a documentation link; the name searches are recorded under Open items. The version stays 0.1.0 and no release tag is made until the maintainer asks (`AGENTS.md` §12.9).
- **M4 Connect (P2):** XML ↔ JSON conversion, link from XMLens, CSAF and other profiles, project save and ZIP. Done when only schemas with verified redistribution terms are bundled. Status (2026-12-30): conversion with the XPath Functions 3.1 representation and JsonML (ADR-0008), CSAF / SARIF / CycloneDX / SPDX recognition and summaries, projects in IndexedDB and ZIP, and the same-origin hand-off ([`docs/handoff.md`](./handoff.md)) are done. No schema is bundled; the XMLens side of the hand-off is not built yet.

## Open items and risks

- **Name:** checked 2026-12-30. Nothing named "Braceglass" was found; this is a record of searches, not legal clearance.
  - GitHub repository search: only this repository. Web search: no software or product of that name.
  - npm: the registry search API returns no package for `braceglass` (total 0), and the package page `registry.npmjs.org/braceglass` does not exist (checked through a web fetch; the registry is not reachable from the development shell).
  - USPTO Trademark Search, word mark `braceglass`, live and dead: no results. Marks for the word "BRACE" alone exist, some in classes 9 and 42 (software).
  - WIPO Global Brand Database (90 data sources, EU filings included): no mark containing `braceglass`; a fuzzy search lists only other names (for example FRANCEGLASS, BRAZENGLASS, BRAVECLASS).
  - J-PlatPat (Japan Patent Office): no mark for `braceglass`; a similar-pronunciation search for ブレースグラス finds no mark containing ブレース.
  - Not checked: EUIPO and other national registers directly (EU data only through the WIPO database), unregistered use, and other package registries (PyPI and crates.io were not reachable).
- **Versions and sizes:** npm registry data for the candidate libraries is unverified; measure in the milestone that adds them.
- **Validator accuracy:** measured in M2 ([`docs/conformance.md`](./conformance.md)); formats without a checker and unknown keywords are named in the UI.
- **Error locations:** validators return value pointers; map them to editor offsets with a pointer → offset table. Duplicate keys make a pointer ambiguous, so a display rule is needed.
- **Bundled schemas:** none are bundled. The CSAF 2.0 and SARIF 2.1.0 JSON schemas are published under the OASIS copyright notice (copies may be made and distributed with the notice, the files may not be modified; per the Debian copyright files of their packages), which is not on the allowed license list in `AGENTS.md` §4.1. CycloneDX and SPDX schema terms are unverified. Users load schemas themselves until the maintainer decides.
- **Large-file limits:** measured in M1 ([`docs/performance.md`](./performance.md)): editable up to 8 MiB, read-only editor up to 48 MiB, tree only up to 128 MiB. Worker memory grows with the number of values, not only the file size.
- **Development environment:** Claude Code only (decided 2026-12-22). XMLens rules for Google AI Studio are not carried over.
