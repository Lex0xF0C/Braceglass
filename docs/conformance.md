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
