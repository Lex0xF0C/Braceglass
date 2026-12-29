# Conformance results

Braceglass runs the official test suites with its unit tests (`npm run test`), so every CI run checks them. This page records the latest results; update it when a suite or an implementation changes.

## JSONPath (RFC 9535)

- **Suite:** [JSONPath Compliance Test Suite](https://github.com/jsonpath-standard/jsonpath-compliance-test-suite), commit `9c3681e` (2026-12-09), vendored in [`tests/conformance/jsonpath/`](../tests/conformance/jsonpath/).
- **Implementation:** `packages/core/src/query.ts` (ADR-0005).
- **Runner:** `packages/core/src/query.conformance.test.ts`. A test passes when an invalid selector is rejected, or when the values and the normalized paths of the results equal one of the expected result lists.
- **Result (2026-12-29):** 753 of 753 tests pass (483 valid selectors with expected results, 270 invalid selectors rejected).

| Area (suite tags) | Tests | Passed |
| ----------------- | ----: | -----: |
| All tests         |   753 |    753 |
| `boundary`        |    34 |     34 |
| `case`            |     9 |      9 |
| `count`           |    23 |     23 |
| `filter`          |     3 |      3 |
| `function`        |   126 |    126 |
| `index`           |    36 |     36 |
| `length`          |    25 |     25 |
| `match`           |    34 |     34 |
| `search`          |    36 |     36 |
| `slice`           |    74 |     74 |
| `unicode`         |   105 |    105 |
| `value`           |     9 |      9 |
| `whitespace`      |   210 |    210 |

Tests can carry several tags or none, so the tagged rows do not add up to the total.

## JSON Schema (drafts 4, 7, 2019-09, 2020-12)

- **Suite:** [JSON-Schema-Test-Suite](https://github.com/json-schema-org/JSON-Schema-Test-Suite), commit `5010d02` (2026-12-21), vendored as one bundle in [`tests/conformance/json-schema/`](../tests/conformance/json-schema/). The suite now keeps one directory of tests and marks each test case with the releases it applies to (`compatibility`); the runner follows the suite's matching rules.
- **Implementation:** `packages/schema` with `@cfworker/json-schema` 4.2.0 (ADR-0006).
- **Runner:** `packages/schema/src/suite.conformance.test.ts` compares every run with [`expected-results.json`](../tests/conformance/json-schema/expected-results.json), so a test that starts to fail, or to pass, fails the check until this page is updated.
- **Groups:** _required_ tests; _format_ tests (tagged `format-assertion`, run with format assertion on; format assertion is optional in every draft); _optional_ tests (the suite's `optional/` directory). Tests tagged `format-annotation` run with format assertion off, as the 2019-09 and 2020-12 defaults require.
- **Result (2026-12-29):**

| Draft    | Required  | Format  | Optional |
| -------- | --------- | ------- | -------- |
| 2020-12  | 1400/1402 | 708/841 | 165/185  |
| 2019-09  | 1370/1372 | 696/829 | 149/166  |
| draft-07 | 1034/1036 | 628/761 | 113/131  |
| draft-04 | 721/723   | 247/247 | 102/112  |

Known gaps:

- **Required, 2019-09 and 2020-12:** `$vocabulary` is not honoured, so a custom meta-schema that leaves out the validation vocabulary still validates (`vocabulary.json`, 2 tests).
- **Required, draft-04 and draft-07:** a sibling `id`/`$id` next to `$ref` changes the base URI, which these drafts forbid (`id-legacy.json`, 2 tests).
- **Format:** `idn-email`, `idn-hostname`, `iri`, and `iri-reference` have no checker and are accepted as is (the Schema tab names them); `hostname` does not check A-label (Punycode) rules.
- **Optional:** numbers are converted to doubles before validation, so the big-number tests fail (`bignum.json`); `contentEncoding` and `contentMediaType` are not asserted in draft-07; some cross-draft references and identifiers inside unknown keywords are handled as the current draft.
