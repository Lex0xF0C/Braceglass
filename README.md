# Braceglass

Braceglass is a browser-only, MIT-licensed tool for analyzing and visualizing the structure of JSON documents. Everything runs in your browser: nothing is uploaded and there is no telemetry.

[日本語](./README.ja.md)

Open it at <https://lex0xf0c.github.io/Braceglass/>. After the first visit it also works offline.

## What it does

- **Open:** pick a file, drop it on the window, or paste JSON into the editor. JSON, JSON with comments (JSONC), and JSON Lines are recognized and labelled.
- **Read:** an editor with highlighting, a tree view you can use with the keyboard, and a breadcrumb that shows the JSON Pointer and JSONPath of the selected value, ready to copy. The editor caret and the tree follow each other.
- **Check:** syntax errors with their line and column, plus interoperability warnings: duplicate keys, integers beyond 2^53, numbers that overflow or lose precision, lone surrogates, noncharacters, byte order marks, comments, and trailing commas.
- **Summarize:** counts per type, depth, most frequent keys, and the largest subtrees.
- **Shape:** for the items of every array, how often each member name occurs and which types its values have, grouped by path pattern (for example `$['features'][*]`).
- **Table:** show an array of objects as a table, one row per item, and save it as CSV.
- **Treemap:** see which parts of a document take the most space, as a treemap or a table, and save it as SVG or PNG.
- **Query:** JSONPath (RFC 9535) with filters and the standard functions; results are marked in the editor and listed with their paths. All 753 tests of the JSONPath Compliance Test Suite pass ([`docs/conformance.md`](./docs/conformance.md)).
- **Validate:** JSON Schema drafts 2020-12, 2019-09, draft-07, and draft-04 against schema files you load. References are resolved only among those files; nothing is downloaded. Click a problem to jump to the value. Results of the official JSON-Schema-Test-Suite are in [`docs/conformance.md`](./docs/conformance.md).
- **Compare:** open a second document and see what was added, removed, changed, or moved, by JSON Pointer. Array items can be matched by a member such as `id`. Save the changes as a JSON Patch (RFC 6902).
- **Read schemas:** see how the loaded schema files reference each other, as a graph and a table, list their definitions, and see which properties are required.
- **Profiles:** CSAF 2.x advisories, SARIF 2.1 logs, CycloneDX BOMs, and SPDX documents are recognized and summarized (title, tracking ID, product and vulnerability counts, results by level, component and package counts), with each fact linked to its place in the document. Load the official schema in the Schema tab to validate; no schema is bundled or downloaded.
- **Projects:** keep several documents with their schemas and the schema chosen for each, save them in this browser, or export and import them as ZIP files.
- **Convert:** save a document as the XML representation of JSON defined in W3C XPath Functions 3.1, and turn such XML back into JSON without losing number lexemes or duplicate keys. Any other XML becomes JSON through JsonML; what JSON cannot hold (comments, processing instructions) is reported. `.xml` files opened in the app are converted. A page on the same site, such as XMLens, can hand a document over ([`docs/handoff.md`](./docs/handoff.md)); the XMLens side is not available yet.
- **Tidy:** format, minify, and sort keys without changing how numbers and strings are written.
- **Large files:** up to 8 MB everything is editable; up to 48 MB the editor is read-only; up to 128 MB the tree, problems, and statistics still work. See [`docs/performance.md`](./docs/performance.md).

## Privacy and storage

- Documents and schemas are read and processed in your browser. Braceglass sends no telemetry and makes no network request on its own; schema references (`$ref`, `$schema`, `$id`) are never downloaded.
- Projects you save are kept in this browser (IndexedDB) until you delete them in the Project tab. After the first visit, the app's own files are cached by a service worker so that it works offline. Clearing the site data in your browser removes both.

## Browsers

Use a current version of a Chromium-based browser (Chrome, Edge), Firefox, or Safari. The end-to-end tests run in Chromium, Firefox, and WebKit.

## Known limits

- **JSON Schema:** `$vocabulary` is not honoured; `idn-email`, `idn-hostname`, `iri`, and `iri-reference` formats are not checked (the Schema tab names them). Details: [`docs/conformance.md`](./docs/conformance.md).
- **Profiles:** no official schema is bundled; load it in the Schema tab to validate a CSAF or SARIF document.
- **Sizes:** validation and comparison work on documents up to 48 MB, XML conversion up to 32 MB.
- **Project ZIP files:** stored and DEFLATE entries only (no ZIP64 or encryption), at most 500 files and 128 MB unpacked.

Plans and the state of each milestone are in [`docs/IMPLEMENTATION_PLAN.md`](./docs/IMPLEMENTATION_PLAN.md).

## Development

Requires Node.js 22.12 or later.

```
npm ci
npm run dev      # http://localhost:3000
npm run check    # lint, format, types, tests, and policy checks
npm run build    # static site in dist/
npm run test:e2e # end-to-end tests (run `npx playwright install chromium firefox webkit` once)
```

Contributor and agent rules are in [`AGENTS.md`](./AGENTS.md).

## License

[MIT](./LICENSE). Third-party notices: [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md).
