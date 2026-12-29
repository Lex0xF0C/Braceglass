# ADR-0006: JSON Schema Validation with @cfworker/json-schema

- **Status:** Accepted
- **Date:** 2026-12-29

## Context

M2 adds JSON Schema validation (plan: "JSON Schema validation", P1) for drafts 2020-12, 2019-09, draft-07, and draft-04, with schemas loaded by the user and `$ref` resolved only among local files. The plan asked to compare `@cfworker/json-schema` (first choice) and `@hyperjump/json-schema` (runner-up) on the official test suite and record the result here.

Constraints from AGENTS.md: no code generation at run time (CRITICAL rule 1, which excludes Ajv), no remote fetching of `$ref`, `$schema`, or `$id` (CRITICAL rule 2), heavy work in the document worker with cancellation, and the official suite run and published per draft (§6).

## Comparison

Both validators ran on the vendored JSON-Schema-Test-Suite (commit `5010d02`) with `scripts/compare-validators.mjs`, in the CI job of PR #9 (GitHub-hosted Ubuntu runner, Node.js 22, 2026-12-29). Every referenced schema of a test case was registered first. Groups as in `docs/conformance.md`: _required_, _format_ (format assertion on), _optional_. "Threw" counts tests where the validator raised an exception in this runner; those were not investigated further.

| Draft    | Validator                | Required            | Format  | Optional | Time   |
| -------- | ------------------------ | ------------------- | ------- | -------- | ------ |
| 2020-12  | `@cfworker/json-schema`  | 1400/1402           | 708/841 | 165/185  | 50 ms  |
| 2020-12  | `@hyperjump/json-schema` | 1398/1402 (4 threw) | 835/841 | 153/185  | 316 ms |
| 2019-09  | `@cfworker/json-schema`  | 1370/1372           | 696/829 | 149/166  | 35 ms  |
| 2019-09  | `@hyperjump/json-schema` | 1368/1372 (4 threw) | 823/829 | 134/166  | 142 ms |
| draft-07 | `@cfworker/json-schema`  | 1034/1036           | 628/761 | 113/131  | 23 ms  |
| draft-07 | `@hyperjump/json-schema` | 1028/1036 (6 threw) | 755/761 | 109/131  | 71 ms  |
| draft-04 | `@cfworker/json-schema`  | 721/723             | 247/247 | 102/112  | 11 ms  |
| draft-04 | `@hyperjump/json-schema` | 715/723 (6 threw)   | 247/247 | 97/112   | 46 ms  |

Other facts (npm registry metadata read on 2026-12-29; sizes not measured for `@hyperjump/json-schema`):

- `@cfworker/json-schema` 4.2.0: MIT, no runtime dependencies, synchronous API, about 12 KB gzipped before minification (its compiled sources concatenated). References are looked up in a table the caller fills; an unknown reference throws "Unresolved $ref". The npm package ships no license file.
- `@hyperjump/json-schema` 1.18.1: MIT, 7 runtime dependencies plus the peer `@hyperjump/browser`; asynchronous API. Its README says that schemas available on the web are loaded automatically, so unregistered references would have to be intercepted to keep CRITICAL rule 2.

## Decision

Braceglass validates with `@cfworker/json-schema` 4.2.0, wrapped by `packages/schema`:

- Every loaded file is registered under its `$id`, or under the retrieval URI `https://braceglass.invalid/schemas/<file name>` (the reserved `.invalid` domain never resolves), so relative references such as `common.json#/$defs/x` find the loaded file. A reference to anything else is reported as unresolved; nothing is fetched.
- The draft comes from `$schema` or from the user. draft-06 is checked with the draft-07 rules and said so; without a known `$schema`, 2020-12 is assumed and said so.
- Format assertion is a setting (on by default, because users validate data). Off, `format` is an annotation, as the 2019-09 and 2020-12 defaults require; the validator's shared format table is emptied for one synchronous run and restored.
- Errors are collected without short circuit. Summary errors of combining keywords (`properties`, `items`, `allOf`, `$ref`, …) that repeat a deeper error are folded into a count.
- Keywords that no supported draft defines and formats without a checker are listed in the UI (AGENTS.md §8).
- The document is converted to plain data with `toJsValue` in the worker; JSON Lines records are validated one by one against one prepared schema. Documents above 48 MiB are not validated.

## Consequences

- The required group fails only 2 tests per draft (`$vocabulary` in 2019-09 and 2020-12; a sibling `id` next to `$ref` in draft-04 and draft-07). These are listed in `docs/conformance.md`, and `packages/schema/src/suite.conformance.test.ts` fails when the results change.
- `idn-email`, `idn-hostname`, `iri`, and `iri-reference` are not checked, and `hostname` does not check Punycode labels; the UI names unchecked formats. Own checkers can be added later through the format table.
- Numbers are validated as doubles, like `JSON.parse`; big-number tests of the optional group fail. With duplicate keys the last member is validated, and a problem's pointer leads to that same last member.
- The upstream MIT license and third-party notices are kept in `scripts/notice-supplements/@cfworker__json-schema/`, because the npm package has no license file.
- Validation reads only the loaded files and the document; there is still no network access.

## Alternatives considered

- **`@hyperjump/json-schema`:** better format coverage (it checks internationalized formats) and output formats, but more dependencies, an asynchronous API, slower in this run, and automatic loading of web schemas that would have to be blocked. Kept as the alternative if format coverage becomes the main need.
- **Ajv:** excluded because it compiles validators with `new Function` (CRITICAL rule 1).
- **An own validator:** possible later, but the suite results above leave little to gain for the effort.
