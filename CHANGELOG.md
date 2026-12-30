# Changelog

This changelog separates **development changelog versions** (`DEV-NNNN`, a monotonic 4-digit sequence assigned whenever changes land on `main`) from **product release versions** (`vX.Y.Z`, Semantic Versioning, assigned only at official releases). Pull requests stage entries under `[Pending]` without a `DEV` number; see [`AGENTS.md` §12](./AGENTS.md#12-changelog-policy) and [`docs/adr/0002-changelog-dev-versioning.md`](./docs/adr/0002-changelog-dev-versioning.md).
本ファイルは、開発変更履歴バージョン（`main` に変更が入るたびに採番する単調増加の `DEV-NNNN`）と製品リリースバージョン（正式リリース時のみ付与するセマンティックバージョニング `vX.Y.Z`）を分けて管理します。PR は番号を採番せず `[Pending]` に追記します。詳しくは [`AGENTS.md` §12](./AGENTS.md#12-changelog-policy) と [`docs/adr/0002-changelog-dev-versioning.md`](./docs/adr/0002-changelog-dev-versioning.md) を参照してください。

## [Pending]

(none)

## [DEV-0021] - 2026-12-30

- **Sync:** PR #22
- **Tool:** Claude Code
- **Refs:** README.md, README.ja.md, packages/app/src/App.tsx, packages/app/src/constants.ts, packages/app/src/styles.css, locales/en.json, locales/ja.json, tests/e2e/app.spec.ts, docs/IMPLEMENTATION_PLAN.md

### Added

- **About box (v1):** storage (projects in IndexedDB, offline cache), formats, standards, recognized profiles, size limits taken from the size tiers, and a link to the README in the current language. The box scrolls when the window is short. End-to-end test in English and Japanese with axe.
- **README (v1):** privacy and storage, supported browsers, and known limits, in English and Japanese.

### Changed

- **README:** the XMLens hand-off now says that the XMLens side is not available yet.
- **Plan:** v1 release status and the name searches (npm, USPTO, WIPO Global Brand Database, J-PlatPat) with what was not checked.

## [DEV-0020] - 2026-12-30

- **Sync:** PR #16
- **Tool:** Claude Code (with Dependabot)
- **Refs:** package.json, package-lock.json, packages/app/package.json, THIRD_PARTY_NOTICES.md, packages/app/public/THIRD_PARTY_NOTICES.md

### Changed

- **Dependencies:** `@codemirror/view` 6.44.2 → 6.44.5 (runtime, MIT; third-party notices updated), and the development tools `@playwright/test` 1.66.1, `typescript-eslint` 8.77.0, and `vite` 8.4.6.

## [DEV-0019] - 2026-12-30

- **Sync:** PR #21
- **Tool:** Claude Code
- **Refs:** docs/IMPLEMENTATION_PLAN.md, README.md, README.ja.md, locales/en.json, locales/ja.json

### Changed

- **Plan:** M4 status, the own XML parser and ZIP code in the dependency table, the name check before v1 (GitHub and web searches; npm and trademark registers left to the maintainer), and the terms found for the CSAF and SARIF schemas, which stay unbundled.

### Fixed

- **Project tab:** the list of saved projects no longer writes "1 documents".

## [DEV-0018] - 2026-12-30

- **Sync:** PR #20
- **Tool:** Claude Code
- **Refs:** packages/app/src/handoff.ts, packages/app/src/handoff.test.ts, packages/app/src/App.tsx, locales/en.json, locales/ja.json, tests/e2e/app.spec.ts, docs/handoff.md, README.md, README.ja.md

### Added

- **Hand-off from XMLens (M4):** a page of the same origin, such as XMLens on the same GitHub Pages site, can open Braceglass with `#receive` and send one JSON or XML document with `postMessage`; XML is converted with the mapping the sender names. Messages from other origins or windows are ignored. The protocol is in `docs/handoff.md` (`packages/app/src/handoff.ts`).

## [DEV-0017] - 2026-12-30

- **Sync:** PR #19
- **Tool:** Claude Code
- **Refs:** packages/core/src/project.ts, packages/core/src/zip.ts, packages/core/src/index.ts, packages/app/src/project/, packages/app/src/panels/ProjectPanel.tsx, packages/app/src/App.tsx, packages/app/src/styles.css, locales/en.json, locales/ja.json, tests/e2e/app.spec.ts, README.md, README.ja.md

### Added

- **Projects (M4):** a Project tab keeps several documents together with the schema files of the Schema tab and the schema chosen for each document. Projects are saved in this browser (IndexedDB) and listed for opening or deleting, or exported to and imported from ZIP files with a `braceglass-project.json` manifest; archives without a manifest are read by file name. ZIP reading and writing (stored and DEFLATE entries through the browser's compression streams, UTF-8 names, CRC checks; no ZIP64 or encryption; unsafe paths, more than 500 files, or more than 128 MiB unpacked are refused) is in `packages/core/src/zip.ts`, the project format in `packages/core/src/project.ts`.

## [DEV-0016] - 2026-12-30

- **Sync:** PR #18
- **Tool:** Claude Code
- **Refs:** packages/core/src/profiles.ts, packages/core/src/index.ts, packages/workers/src/engine.ts, packages/workers/src/protocol.ts, packages/app/src/App.tsx, packages/app/src/panels/StatsPanel.tsx, packages/app/src/editor/jsonEditor.ts, packages/app/src/styles.css, locales/en.json, locales/ja.json, tests/e2e/app.spec.ts, tests/fixtures/, AGENTS.md, README.md, README.ja.md

### Added

- **Domain profiles (M4):** CSAF 2.x, SARIF 2.1, CycloneDX, and SPDX 2/3 documents are recognized by their own marker members. The status bar names the profile, and the Statistics tab lists facts such as the title, tracking ID, product IDs, vulnerabilities, results by level, and component or package counts, each linked to its place in the document. No schema is bundled: CSAF and SARIF schemas carry the OASIS copyright notice (copying allowed, no modification), which is not on the allowed license list, so users load the official schemas themselves (`packages/core/src/profiles.ts`, `tests/fixtures/advisory.csaf.json`).

### Fixed

- **Editor:** the editor's scrolling area is a tab stop, so a read-only editor (large files) can be scrolled by keyboard, and axe no longer reports it once the text overflows.

## [DEV-0015] - 2026-12-30

- **Sync:** PR #17
- **Tool:** Claude Code
- **Refs:** packages/core/src/xml.ts, packages/core/src/xmljson.ts, packages/core/src/index.ts, packages/workers/src/, packages/app/src/App.tsx, packages/app/src/panels/ConvertPanel.tsx, packages/app/src/styles.css, locales/en.json, locales/ja.json, tests/e2e/app.spec.ts, docs/adr/0008-xml-json-conversion.md, README.md, README.ja.md

### Added

- **XML ↔ JSON conversion (M4):** a Convert tab saves the document as the XML representation of JSON in W3C XPath Functions 3.1 (`fn:json-to-xml`) and converts XML back to JSON, either from that representation (`fn:xml-to-json`) or from any XML through JsonML. Number lexemes and duplicate keys survive; strings with characters that XML cannot carry use the escaped form. XML can be opened, dropped, or pasted; its encoding is read from the byte order mark or the XML declaration. Comments, processing instructions, the document type declaration, and white-space-only text that JSON does not hold are counted in the result (ADR-0008).
- **`parseXml`** (`packages/core/src/xml.ts`): DOM-free XML 1.0 parser with offsets; document type declarations with an internal subset and undefined entities are refused.

## [DEV-0014] - 2026-12-30

- **Sync:** PR #15
- **Tool:** Claude Code
- **Refs:** tests/e2e/playwright.config.ts, tests/e2e/app.spec.ts, tests/e2e/helpers.ts, .github/workflows/ci.yml, packages/app/src/styles.css, AGENTS.md, docs/IMPLEMENTATION_PLAN.md, README.md, README.ja.md

### Added

- **End-to-end tests in three browsers (M3):** the feature specs now run in Chromium, Firefox, and WebKit (performance budgets, size tiers, and offline support stay in Chromium). New tests use every M3 feature by keyboard and in Japanese, with axe checks. In Firefox, axe skips the inside of the two charts, which crashed the page there; the charts keep their titles and table alternatives.

### Changed

- **Compare tab:** the member-name field is wide enough for its placeholder.

## [DEV-0013] - 2026-12-29

- **Sync:** PR #14
- **Tool:** Claude Code
- **Refs:** packages/schema/src/map.ts, packages/schema/src/index.ts, packages/viz/src/graph.ts, packages/viz/src/index.ts, packages/workers/src/, packages/app/src/App.tsx, packages/app/src/panels/SchemaPanel.tsx, packages/app/src/panels/SchemaMapPanel.tsx, packages/app/src/styles.css, locales/en.json, locales/ja.json, tests/e2e/app.spec.ts, README.md, README.ja.md

### Added

- **Schema reading (M3):** the Schema tab has four views: Validation, References, Definitions, and Required properties. References shows the `$ref`, `$dynamicRef`, and `$recursiveRef` graph between the loaded files and their definitions as a drawing (up to 150 nodes) and a table that lists every reference with its target or why it is unresolved; Definitions lists the entries of `$defs` and `definitions` with title, type, and how often they are referenced; Required properties lists every property of every schema with `properties`, whether it is required, its type, and its reference. The views work without an open document.
- **`readSchemas`** (`packages/schema/src/map.ts`): walks subschemas through applicator keywords only and resolves references like the validator does (`$id`, draft-04 `id`, embedded resources, JSON Pointer fragments, `$anchor`, plain-name `id` fragments), never fetching. **`layoutGraph`** (`packages/viz/src/graph.ts`): layered graph layout with cycle breaking and barycenter ordering.

## [DEV-0012] - 2026-12-29

- **Sync:** PR #13
- **Tool:** Claude Code
- **Refs:** packages/viz/, packages/core/src/sizes.ts, packages/core/src/index.ts, packages/workers/src/, packages/app/src/App.tsx, packages/app/src/panels/TreemapPanel.tsx, packages/app/src/treemap/model.ts, packages/app/src/download.ts, packages/app/src/styles.css, packages/app/package.json, package.json, package-lock.json, eslint.config.mjs, locales/en.json, locales/ja.json, tests/e2e/app.spec.ts, AGENTS.md, README.md, README.ja.md

### Added

- **Treemap (M3):** a Treemap tab shows how the source text of a value is divided among its members and items, with area proportional to UTF-8 bytes, one to four levels deep (40 children per container and 1,500 values at most; the rest are grouped). Clicking a value reveals it, and clicking an object or array shows its contents; Up one level and Show the selected value move the view. A table view lists the same values with type, size, and share for keyboard and screen-reader use. The treemap can be saved as SVG or PNG.
- **`packages/viz`:** DOM-free squarified treemap layout (Bruls, Huizing, and van Wijk). `sizeTree` in `packages/core` measures subtree sizes in the worker.

## [DEV-0011] - 2026-12-29

- **Sync:** PR #12
- **Tool:** Claude Code
- **Refs:** packages/core/src/table.ts, packages/core/src/index.ts, packages/workers/src/, packages/app/src/App.tsx, packages/app/src/panels/TablePanel.tsx, packages/app/src/styles.css, locales/en.json, locales/ja.json, tests/e2e/app.spec.ts, tests/e2e/helpers.ts, README.md, README.ja.md

### Added

- **Table view and CSV (M3):** a Table tab shows an array of objects with one row per item and one column per member name (in order of first appearance; items that are not objects go in a value column). Arrays with mostly object items are offered in a list, and any other array can be shown from the selected value. Rows come 100 at a time; the row number reveals the item. The whole table can be saved as CSV (RFC 4180, CRLF), by default with protection against spreadsheet formulas and a byte order mark. `packages/core/src/table.ts` builds the columns and the CSV in the worker.

## [DEV-0010] - 2026-12-29

- **Sync:** PR #11
- **Tool:** Claude Code
- **Refs:** packages/core/src/diff.ts, packages/core/src/serialize.ts, packages/core/src/index.ts, packages/workers/src/, packages/app/src/App.tsx, packages/app/src/download.ts, packages/app/src/panels/DiffPanel.tsx, packages/app/src/styles.css, locales/en.json, locales/ja.json, tests/e2e/app.spec.ts, tests/fixtures/, docs/adr/0007-own-structural-diff.md, docs/IMPLEMENTATION_PLAN.md, README.md, README.ja.md

### Added

- **Structural diff and JSON Patch (M3):** a Compare tab opens a second document and compares it with the open one by JSON Pointer in the worker, by position or by a member name that identifies array items (for example `id`). Changes are listed as added, removed, changed, or moved with values and line and column on both sides; a click reveals the value. The changes can be saved as a JSON Patch (RFC 6902). After a first comparison the document is compared again whenever it is parsed. Documents above 48 MiB are not compared.
- **Diff engine** (`packages/core/src/diff.ts`, ADR-0007): own comparison over the parse index; numbers by exact decimal value, strings after decoding; patch values copied from the source; change and step budgets. `serializeNode` writes one node minified.

### Changed

- **Tabs:** the panel tabs wrap onto a second row when the window is narrow.

## [DEV-0009] - 2026-12-29

- **Sync:** PR #10
- **Tool:** Claude Code
- **Refs:** packages/app/src/App.tsx, packages/app/src/panels/ShapePanel.tsx, locales/en.json, locales/ja.json, tests/e2e/app.spec.ts

### Fixed

- **Shape tab:** a collection with one item reads "(1 item)" in English instead of "(1 items)".

## [DEV-0008] - 2026-12-29

- **Sync:** PR #9
- **Tool:** Claude Code
- **Refs:** packages/schema/, packages/workers/, packages/app/src/App.tsx, packages/app/src/panels/SchemaPanel.tsx, packages/app/src/styles.css, package.json, package-lock.json, locales/en.json, locales/ja.json, THIRD_PARTY_NOTICES.md, packages/app/public/THIRD_PARTY_NOTICES.md, scripts/generate-notices.mjs, scripts/generate-notices.test.mjs, scripts/notice-supplements/, scripts/compare-validators.mjs, scripts/vendor-json-schema-suite.mjs, tests/conformance/json-schema/, tests/fixtures/, tests/e2e/app.spec.ts, docs/adr/0006-json-schema-validator.md, docs/conformance.md, docs/IMPLEMENTATION_PLAN.md, AGENTS.md, README.md, README.ja.md

### Added

- **JSON Schema validation (M2):** a Schema tab loads one or more schema files, picks the main schema and the draft (from `$schema`, or 2020-12, 2019-09, draft-07, draft-04), and validates the document in the worker, JSON Lines record by record. Problems list the instance pointer, a localized message per keyword, the validator's own message, and line and column; a click reveals the value. After a first validation the document is validated again whenever it is parsed. Unknown keywords and formats without a check are named. Documents above 48 MiB are not validated.
- **`packages/schema`:** adapter for `@cfworker/json-schema` 4.2.0 (MIT, no runtime dependencies, no code generation; ADR-0006). References resolve only among loaded files, under their `$id` or a local URI built from the file name (`https://braceglass.invalid/schemas/<name>`); nothing is fetched. Format assertion can be switched off, and summary errors of combining keywords are folded into a count.
- **Conformance:** the JSON-Schema-Test-Suite (commit `5010d02`, MIT) is vendored as one bundle and runs for each draft with the unit tests, against published expected results (`docs/conformance.md`). `scripts/compare-validators.mjs` reproduces the comparison with `@hyperjump/json-schema`.

### Changed

- **Third-party notices:** `@cfworker/json-schema` ships no license file, so its upstream MIT license and third-party notices are added from `scripts/notice-supplements/`; the notices generator now prints supplements also for packages without a license file.

## [DEV-0007] - 2026-12-29

- **Sync:** PR #8
- **Tool:** Claude Code
- **Refs:** packages/core/src/query.ts, packages/core/src/iregexp.ts, packages/core/src/value.ts, packages/core/src/index.ts, packages/core/tsconfig.json, packages/workers/src/, packages/app/src/App.tsx, packages/app/src/panels/QueryPanel.tsx, packages/app/src/panels/ShapePanel.tsx, packages/app/src/editor/jsonEditor.ts, packages/app/src/styles.css, locales/en.json, locales/ja.json, tests/conformance/, tests/e2e/app.spec.ts, .prettierignore, docs/adr/0005-own-jsonpath-engine.md, docs/conformance.md, docs/IMPLEMENTATION_PLAN.md, README.md, README.ja.md

### Added

- **JSONPath queries (M2):** a JSONPath tab runs RFC 9535 queries in the worker and lists the first 1,000 results with their normalized paths, values, and line and column; results are marked in the editor and a click reveals the node. Errors name the problem and its position. The Shape tab can run a collection's pattern as a query.
- **JSONPath engine** (`packages/core/src/query.ts`, ADR-0005): own parser and evaluator over the parse index with the RFC 9535 functions, I-Regexp (RFC 9485) translation for `match` and `search`, and a step budget. `toJsValue` converts a node to plain data.
- **Conformance:** the JSONPath Compliance Test Suite (commit `9c3681e`, BSD-2-Clause) is vendored in `tests/conformance/jsonpath/` and runs with the unit tests; all 753 tests pass (`docs/conformance.md`).

### Changed

- **Plan:** `json-p3` is no longer a candidate (ADR-0005).

## [DEV-0006] - 2026-12-29

- **Sync:** PR #7
- **Tool:** Claude Code
- **Refs:** packages/core/src/shape.ts, packages/core/src/jsonpath.ts, packages/core/src/index.ts, packages/workers/src/, packages/app/src/App.tsx, packages/app/src/panels/ShapePanel.tsx, packages/app/src/styles.css, locales/en.json, locales/ja.json, tests/e2e/app.spec.ts, README.md, README.ja.md

### Added

- **Shape summary (M2):** a Shape tab lists the items of arrays grouped by path pattern (a JSONPath query with `[*]` for indices), with item types and, for object items, each member name's count, share, and value types. Computed in the worker on first use; bounded by collection, key, and pattern limits.

### Changed

- **Bottom panel tabs:** arrow keys, Home, and End move between any number of tabs.

## [DEV-0005] - 2026-12-29

- **Sync:** PR #6
- **Tool:** Claude Code
- **Refs:** packages/app/src/App.tsx, locales/en.json, locales/ja.json, tests/e2e/app.spec.ts

### Fixed

- **Tree labels:** singular forms in English ("1 member", "1 item") through `Intl.PluralRules` and `.one` message keys.
- **Problems summary:** worded as "Errors: N · Warnings: N · Notes: N" so that counts of one read correctly.
- **Breadcrumb after typing:** the caret is located again once the typed text has been parsed, so the breadcrumb and tree selection no longer stay empty after typing.

## [DEV-0004] - 2026-12-29

- **Sync:** PR #5
- **Tool:** Claude Code
- **Refs:** packages/workers/, packages/app/src/, packages/app/package.json, packages/core/src/parse.ts, package.json, package-lock.json, vite.config.ts, scripts/csp-build.test.mjs, scripts/license-exceptions.json, THIRD_PARTY_NOTICES.md, packages/app/public/THIRD_PARTY_NOTICES.md, locales/en.json, locales/ja.json, tests/e2e/, tests/fixtures/, .github/workflows/ci.yml, .prettierignore, docs/adr/0004-reader-architecture.md, docs/adr/0001-technology-stack.md, docs/IMPLEMENTATION_PLAN.md, docs/performance.md, AGENTS.md, README.md, README.ja.md

### Added

- **Open and read (M1):** open a file (picker or drag and drop) or paste into the editor; JSON, JSONC, and JSON Lines are labelled in the status bar.
- **Editor:** CodeMirror 6 in a ShadowRoot with JSON/JSONC highlighting, inline diagnostics, search, folding, and format / minify / sort keys (source-preserving). Tab does not trap focus.
- **Tree view:** virtualized WAI-ARIA tree computed in the worker (lazy expansion, windowed rows), keyboard navigation, and two-way sync with the editor caret.
- **Breadcrumb:** path of the selected value with its JSON Pointer and normalized JSONPath and copy buttons.
- **Problems and statistics panels:** diagnostics with line, column, and pointer (click to jump), and document statistics with the most frequent keys and largest subtrees.
- **Document worker** (`packages/workers`): parsing, statistics, tree windows, locations, and formatting off the main thread, with request timeouts and cancellation.
- **Size tiers:** editable up to 8 MiB, read-only editor up to 48 MiB, tree only up to 128 MiB, refused above (measured in `docs/performance.md`).
- **Offline support:** generated service worker copied from XMLens.
- **E2E tests:** Playwright + axe (Chromium) for the workbench, both languages, tiers, offline, and performance budgets; CI job `e2e`. Dev dependencies `@playwright/test` (Apache-2.0), `@axe-core/playwright` and `axe-core` (MPL-2.0, maintainer-approved dev-only exceptions).
- **ADR-0004** (reader architecture) and `docs/performance.md`.

### Changed

- **Parser speed and memory:** number checks no longer use regular expressions or a conversion for plain decimals, and the index is copied into exact-size arrays after parsing (about half the parse time and less retained memory on coordinate-heavy data).
- **Runtime dependencies:** CodeMirror 6 packages at the versions XMLens ships (all MIT); third-party notices regenerated.

## [DEV-0003] - 2026-12-29

- **Sync:** PR #4
- **Tool:** Claude Code
- **Refs:** packages/core/src/parse.ts, packages/core/src/diagnostics.ts, packages/core/src/analyze.ts, packages/core/src/navigate.ts, packages/core/src/jsonpath.ts, packages/core/src/lines.ts, packages/core/src/stats.ts, packages/core/src/serialize.ts, packages/core/src/index.ts, docs/adr/0003-own-json-parser.md, docs/adr/0001-technology-stack.md, docs/IMPLEMENTATION_PLAN.md

### Added

- **Parser with offsets (M1):** `parseJson` / `analyzeJson` in `packages/core` build a compact typed-array index of JSON, JSONC (comments, trailing commas), and JSON Lines documents, keeping raw number lexemes, duplicate keys, and UTF-16 offsets. Iterative, with a depth limit. Syntax errors stop at the first error; interoperability findings (duplicate keys, integers beyond 2^53, number overflow, underflow, and excess precision, lone surrogates, noncharacters, BOM, comments, trailing commas, scalar root) are structured warnings with message keys and JSON Pointers (ADR-0003).
- **Navigation helpers:** JSON Pointer and normalized JSONPath (RFC 9535 §2.7) of a node, pointer resolution, node at an offset, child slices, and line/column lookup.
- **Statistics:** counts per type, maximum depth, key frequency, container sizes, longest string, and the largest subtrees.
- **Formatting:** source-preserving format, minify, and key sorting; JSON Lines stay one record per line.

### Changed

- **ADR-0001 and the implementation plan:** parsing uses the in-repo parser instead of `jsonc-parser` (ADR-0003).

## [DEV-0002] - 2026-12-29

- **Sync:** PR #2, PR #3
- **Tool:** Claude Code
- **Refs:** .github/workflows/ci.yml, .github/workflows/pages.yml, package.json, package-lock.json, packages/app/package.json, THIRD_PARTY_NOTICES.md, packages/app/public/THIRD_PARTY_NOTICES.md

### Changed

- **GitHub Actions (Dependabot, PR #2):** `actions/setup-node` moved to a newer commit of v7 in `ci.yml` and `pages.yml`.
- **npm dependencies (Dependabot, PR #3):** eslint 10.17.0, prettier 3.10.3, typescript-eslint 8.76.0, vite 8.4.4, vitest 5.1.2, and preact 11.3.0 (runtime). Third-party notices regenerated for preact 11.3.0; its MIT license text is unchanged from 11.2.0.

## [DEV-0001] - 2026-12-23

- **Sync:** PR #1
- **Tool:** Claude Code
- **Refs:** package.json, package-lock.json, vite.config.ts, vitest.config.ts, tsconfig.json, eslint.config.mjs, .prettierrc.json, .prettierignore, .gitignore, .github/workflows/ci.yml, .github/workflows/pages.yml, .github/dependabot.yml, packages/core/, packages/app/, locales/en.json, locales/ja.json, scripts/, AGENTS.md, CLAUDE.md, README.md, README.ja.md, THIRD_PARTY_NOTICES.md, docs/IMPLEMENTATION_PLAN.md, docs/adr/0001-technology-stack.md, docs/adr/0002-changelog-dev-versioning.md

### Added

- **M0 scaffold:** npm workspaces with `packages/core` (DOM-free; JSON Pointer helpers per RFC 6901 and `formatMessage` / `resolveLocale` for i18n, with Vitest tests) and `packages/app` (Vite 8 + Preact 11 shell: title bar, language switch, About dialog with version, MIT license, and privacy notice, and a local-only status bar).
- **Strict CSP:** the production CSP from XMLens in `packages/app/index.html` and `PRODUCTION_CSP` in `vite.config.ts`, a dev-server-only CSP with a per-process style nonce, and `scripts/csp-build.test.mjs`, which builds the app and asserts the exact CSP, no inline scripts or styles, and relative asset URLs for sub-path deployment.
- **Quality gates copied from XMLens:** ESLint (with `no-eval`, `no-new-func`, and DOM-free and network-free globals for `packages/core`), Prettier, `tsc` 7, `i18n:check`, `license:check` (with the build-time exceptions reviewed in XMLens), `notices:generate` / `notices:check`, and `changelog:check`, combined in `npm run check`.
- **CI and deployment:** `ci.yml` (check, build, and `npm audit --audit-level=high`) and `pages.yml` (deploys `dist/` from `main` with the official Pages actions, pinned to commit SHAs), plus Dependabot for actions and npm.
- **Documentation:** `AGENTS.md` (Claude Code only; eval ban and no remote `$ref` fetching at the top), `CLAUDE.md`, `docs/IMPLEMENTATION_PLAN.md`, ADR-0001 (technology stack), ADR-0002 (changelog versioning), and `README.md` / `README.ja.md`.
