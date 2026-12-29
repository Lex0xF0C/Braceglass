/**
 * Runs the JSONPath Compliance Test Suite (tests/conformance/jsonpath, RFC 9535). Every test must
 * pass; a failure is listed by name. Results are published in docs/conformance.md.
 */

import { describe, expect, it } from 'vitest';
import cts from '../../../tests/conformance/jsonpath/cts.json';
import { nodeJsonPath } from './navigate';
import { parseJson } from './parse';
import { evaluateJsonPath, parseJsonPath } from './query';
import { toJsValue } from './value';

interface CtsTest {
  readonly name: string;
  readonly selector: string;
  readonly document?: unknown;
  readonly result?: readonly unknown[];
  readonly results?: readonly (readonly unknown[])[];
  readonly result_paths?: readonly string[];
  readonly results_paths?: readonly (readonly string[])[];
  readonly invalid_selector?: boolean;
}

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** Returns null when the test passes, or a short reason. */
function runTest(test: CtsTest): string | null {
  const parsed = parseJsonPath(test.selector);
  if (test.invalid_selector) {
    return parsed.ok ? 'accepted an invalid selector' : null;
  }
  if (!parsed.ok) {
    return `rejected a valid selector (${parsed.error.code} at ${parsed.error.position})`;
  }
  const source = JSON.stringify(test.document);
  const doc = parseJson(source, { format: 'json' });
  if (!doc.ok) {
    return 'document did not parse';
  }
  const evaluated = evaluateJsonPath(doc.index, source, parsed.query);
  if (!evaluated.ok) {
    return 'step budget exceeded';
  }
  const values = evaluated.nodes.map((id) => toJsValue(doc.index, source, id));
  const paths = evaluated.nodes.map((id) => nodeJsonPath(doc.index, source, id));
  const expectedValues = test.result ? [test.result] : (test.results ?? []);
  const expectedPaths = test.result_paths ? [test.result_paths] : (test.results_paths ?? []);
  const valueMatch = expectedValues.findIndex((candidate) => same(candidate, values));
  if (valueMatch < 0) {
    return `values ${JSON.stringify(values).slice(0, 200)}`;
  }
  if (expectedPaths.length > 0 && !expectedPaths.some((candidate) => same(candidate, paths))) {
    return `paths ${JSON.stringify(paths).slice(0, 200)}`;
  }
  return null;
}

describe('JSONPath Compliance Test Suite (RFC 9535)', () => {
  const tests = (cts as { tests: CtsTest[] }).tests;

  it('has the expected number of tests', () => {
    expect(tests.length).toBeGreaterThan(700);
  });

  it('passes every test', () => {
    const failures = tests
      .map((test) => ({ name: test.name, reason: runTest(test) }))
      .filter((entry) => entry.reason !== null)
      .map((entry) => `${entry.name}: ${entry.reason ?? ''}`);
    expect(failures).toEqual([]);
  });
});
