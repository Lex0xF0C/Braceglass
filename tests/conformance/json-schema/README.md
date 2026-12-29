# JSON-Schema-Test-Suite (vendored)

`suite.json` bundles the validation tests of the [JSON-Schema-Test-Suite](https://github.com/json-schema-org/JSON-Schema-Test-Suite): every file of `validation/tests/` and `validation/tests/optional/` (the `proposals/` directory is left out), keyed by file name.

- **Source:** https://github.com/json-schema-org/JSON-Schema-Test-Suite
- **Commit:** `5010d028b8ad1ae1cce4ee85e495730cd38f374a` (2026-12-21)
- **License:** MIT, Copyright (c) 2012 Julian Berman. See [`LICENSE-suite`](./LICENSE-suite).
- **Retrieved:** 2026-12-29
- **Built with:** `node scripts/vendor-json-schema-suite.mjs <checkout> <commit>`
- **Used by:** `packages/schema/src/suite.conformance.test.ts` and `scripts/compare-validators.mjs`. Results: [`docs/conformance.md`](../../../docs/conformance.md); the expected outcome per draft and group is in [`expected-results.json`](./expected-results.json).

The file is test data only; it is not part of the app bundle.
