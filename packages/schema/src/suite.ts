/**
 * Runner for the JSON-Schema-Test-Suite in its single-directory layout, where each test case says
 * which releases it applies to (`compatibility`) and which format behaviour it expects (`tags`).
 * Used by the conformance tests; kept free of test-framework imports.
 */

import type { SchemaDraft } from './drafts';
import { validateInstance, type LoadedSchema } from './validate';

export interface SuiteTest {
  readonly description: string;
  readonly data: unknown;
  readonly valid: boolean;
}

export interface SuiteCase {
  readonly description: string;
  readonly schema: unknown;
  readonly tests: readonly SuiteTest[];
  readonly compatibility?: string;
  readonly tags?: readonly string[];
  readonly externalSchemas?: Readonly<Record<string, unknown>>;
}

export interface SuiteBundle {
  readonly commit: string;
  readonly files: Readonly<Record<string, { readonly tests: readonly SuiteCase[] }>>;
}

export interface DraftResult {
  readonly draft: SchemaDraft;
  readonly total: number;
  readonly passed: number;
  /** `file > case > test` of every failing test. */
  readonly failures: readonly string[];
}

const RELEASE: Readonly<Record<SchemaDraft, number>> = {
  '4': 4,
  '7': 7,
  '2019-09': 2019,
  '2020-12': 2020,
};

/** The compatibility algorithm of the suite's README. */
export function isCompatible(compatibility: string | undefined, draft: SchemaDraft): boolean {
  if (compatibility === undefined) {
    return true;
  }
  const version = RELEASE[draft];
  let valid = true;
  for (const constraint of compatibility.split(',')) {
    const match = /^(<=|=)?(\d+)$/.exec(constraint.trim());
    if (!match) {
      return false;
    }
    const operator = match[1] ?? '';
    const bound = Number(match[2]);
    if (operator === '') {
      valid = version >= bound;
    } else if (operator === '<=') {
      valid = version <= bound;
    } else {
      valid = version === bound;
    }
    if (version <= bound) {
      break;
    }
  }
  return valid;
}

/**
 * Result groups: `required` tests, `format` assertion tests (tagged `format-assertion`, optional
 * in every draft), and `optional` tests (the suite's optional directory).
 */
export type SuiteGroup = 'required' | 'format' | 'optional';

export const SUITE_GROUPS: readonly SuiteGroup[] = ['required', 'format', 'optional'];

export function groupOf(file: string, testCase: SuiteCase): SuiteGroup {
  if (testCase.tags?.includes('format-assertion')) {
    return 'format';
  }
  return file.startsWith('optional/') ? 'optional' : 'required';
}

/** Runs the test cases of one group for one draft. */
export function runSuite(bundle: SuiteBundle, draft: SchemaDraft, group: SuiteGroup): DraftResult {
  let total = 0;
  let passed = 0;
  const failures: string[] = [];
  for (const [file, content] of Object.entries(bundle.files)) {
    for (const testCase of content.tests) {
      if (groupOf(file, testCase) !== group || !isCompatible(testCase.compatibility, draft)) {
        continue;
      }
      const assertFormat = testCase.tags?.includes('format-assertion') ?? false;
      const schemas: LoadedSchema[] = [
        { name: 'main.json', value: testCase.schema },
        ...Object.entries(testCase.externalSchemas ?? {}).map(([uri, value]) => ({
          name: uri,
          value,
          uri,
        })),
      ];
      for (const test of testCase.tests) {
        total += 1;
        const result = validateInstance(test.data, schemas, { draft, assertFormat });
        if (result.ok && result.valid === test.valid) {
          passed += 1;
        } else {
          failures.push(`${file} > ${testCase.description} > ${test.description}`);
        }
      }
    }
  }
  return { draft, total, passed, failures };
}
