/**
 * Runs the JSON-Schema-Test-Suite (tests/conformance/json-schema) for every supported draft and
 * compares the outcome with tests/conformance/json-schema/expected-results.json, which is what
 * docs/conformance.md publishes. A newly failing test fails this check, and so does a newly
 * passing one, so that the published results stay true.
 */

import { describe, expect, it } from 'vitest';
import expected from '../../../tests/conformance/json-schema/expected-results.json';
import bundle from '../../../tests/conformance/json-schema/suite.json';
import { SCHEMA_DRAFTS } from './drafts';
import { runSuite, SUITE_GROUPS, type SuiteBundle } from './suite';

type Expected = Record<
  string,
  Record<string, { total: number; passed: number; failures: string[] }>
>;

describe('JSON-Schema-Test-Suite', () => {
  for (const draft of SCHEMA_DRAFTS) {
    for (const group of SUITE_GROUPS) {
      it(`matches the published results for draft ${draft} (${group})`, () => {
        const result = runSuite(bundle as SuiteBundle, draft, group);
        const published = (expected as Expected)[draft]?.[group];
        expect({ total: result.total, passed: result.passed, failures: result.failures }).toEqual(
          published,
        );
      });
    }
  }
});
