# ADR-0005: Own JSONPath (RFC 9535) Engine over the Parse Index

- **Status:** Accepted
- **Date:** 2026-12-29

## Context

M2 adds JSONPath queries (plan: "JSONPath query", P1): RFC 9535 syntax, results highlighted in the editor and listed as pointers. The plan named `json-p3` (MIT, no runtime dependencies) as the candidate.

Constraints:

- Results must be nodes of the `JsonIndex` (ADR-0003), with offsets and JSON Pointers, so that the editor, the tree, and the result list agree. A library that works on JavaScript values returns values and paths, not offsets, and needs the whole document converted with `JSON.parse` first, which loses duplicate keys and big-integer lexemes and costs memory in the worker.
- No code evaluation (AGENTS.md CRITICAL rule 1).
- The RFC 9535 Compliance Test Suite must pass and its results must be published (AGENTS.md §6).
- The npm registry is not reachable from the development environment, so `json-p3` could not be inspected or measured here.

## Decision

Braceglass implements RFC 9535 in `packages/core/src/query.ts`:

- A recursive-descent parser that follows the ABNF of RFC 9535 §2 and the well-typedness rules of §2.4.3 (function argument and result types, singular queries in comparisons). Rejected queries get a stable error code (`jsonpath.error.<code>` messages) and a position.
- An evaluator over node ids: name, wildcard, index, slice, and filter selectors; child and descendant segments (descendants in document order, iterative); comparisons with RFC 9535 §2.3.5.2.2 semantics (strings by Unicode scalar values); the functions `length`, `count`, `match`, `search`, and `value`.
- `match` and `search` use I-Regexp (RFC 9485) in `packages/core/src/iregexp.ts`: the pattern is checked against the RFC 9485 grammar and translated to an ECMAScript `RegExp` with the `u` flag (RFC 9485 §5.3). Building a `RegExp` is not code evaluation. Invalid patterns make the function false, as RFC 9535 §2.4.6 requires.
- A step budget (50 million node visits by default) stops pathological queries without killing the document worker.
- The worker lists the first 1,000 results with locations; the total count is always reported.

Where RFC 9535 assumes I-JSON and Braceglass accepts more:

- Duplicate member names: a name selector selects every member with that name; comparisons, `length`, and `value` use the last one, as `JSON.parse` would.
- Numbers are compared as doubles, so integers beyond 2^53 may compare equal; the strict checks already warn about them.
- For JSON Lines, `$` is the synthetic array of records, the same root that pointers use.

## Consequences

- The JSONPath Compliance Test Suite (vendored in `tests/conformance/jsonpath/`, BSD-2-Clause) runs with the unit tests; all 753 tests pass at commit `9c3681e`. Results are in `docs/conformance.md`.
- No new runtime dependency; the engine and the I-Regexp translator are about 1,500 lines.
- Measured with Node.js 22 on a synthetic array of 200,000 records (19.2 MB, 2 million values, development machine, 2026-12-29): `$..name` 0.13 s, `$[?@.age > 80].name` 0.08 s, a `match()` filter 0.12 s, `$..*` 0.15 s.
- JSONPath extensions (for example `in`, regular-expression flags, or script expressions) are not supported and are rejected as syntax errors, as AGENTS.md §8 requires.

## Alternatives considered

- **`json-p3`:** implements RFC 9535, Pointer, and Patch on JavaScript values. It would need a converted copy of the document and a second mapping from its normalized paths back to nodes, and duplicate keys would be lost. Its size and code were not verifiable from the development environment.
- **Other JSONPath libraries** (`jsonpath`, `jsonpath-plus`): predate RFC 9535 and evaluate script expressions; `jsonpath-plus` filters use `eval`-like evaluation, which the CSP forbids.
