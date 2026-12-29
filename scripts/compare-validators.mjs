/**
 * Compares JSON Schema validators on the vendored JSON-Schema-Test-Suite (ADR-0006).
 *
 * `@cfworker/json-schema` is a dependency; `@hyperjump/json-schema` is installed only for this
 * comparison:
 *
 *   npm install --no-save @hyperjump/json-schema@1.18.1
 *   node scripts/compare-validators.mjs
 *
 * Prints one line per validator and draft, also as GitHub Actions notices. The grouping and the
 * compatibility rules match packages/schema/src/suite.ts. Nothing is fetched: every referenced
 * schema of a test case is registered first.
 */

import { readFileSync } from 'node:fs';

const bundle = JSON.parse(
  readFileSync(new URL('../tests/conformance/json-schema/suite.json', import.meta.url), 'utf8'),
);

const DRAFTS = [
  { name: '2020-12', release: 2020, dialect: 'https://json-schema.org/draft/2020-12/schema' },
  { name: '2019-09', release: 2019, dialect: 'https://json-schema.org/draft/2019-09/schema' },
  { name: '7', release: 7, dialect: 'http://json-schema.org/draft-07/schema' },
  { name: '4', release: 4, dialect: 'http://json-schema.org/draft-04/schema' },
];
const GROUPS = ['required', 'format', 'optional'];

function isCompatible(compatibility, release) {
  if (compatibility === undefined) {
    return true;
  }
  let valid = true;
  for (const constraint of compatibility.split(',')) {
    const match = /^(<=|=)?(\d+)$/.exec(constraint.trim());
    if (!match) {
      return false;
    }
    const bound = Number(match[2]);
    if (match[1] === '<=') {
      valid = release <= bound;
    } else if (match[1] === '=') {
      valid = release === bound;
    } else {
      valid = release >= bound;
    }
    if (release <= bound) {
      break;
    }
  }
  return valid;
}

function groupOf(file, testCase) {
  if (testCase.tags?.includes('format-assertion')) {
    return 'format';
  }
  return file.startsWith('optional/') ? 'optional' : 'required';
}

function* cases(draft) {
  for (const [file, content] of Object.entries(bundle.files)) {
    for (const testCase of content.tests) {
      if (isCompatible(testCase.compatibility, draft.release)) {
        yield { file, testCase, group: groupOf(file, testCase) };
      }
    }
  }
}

/** JSON round trip; `JSON.parse` keeps a "__proto__" member as an own property. */
function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

const MAIN_URI = 'https://braceglass.invalid/schemas/main.json';

async function cfworker() {
  const { dereference, format, validate } = await import('@cfworker/json-schema');
  const formats = { ...format };
  return {
    name: '@cfworker/json-schema',
    async run(draft, testCase, test) {
      const assertFormat = testCase.tags?.includes('format-assertion') ?? false;
      const lookup = Object.create(null);
      const schema = clone(testCase.schema);
      for (const [uri, external] of Object.entries(testCase.externalSchemas ?? {})) {
        dereference(clone(external), lookup, new URL(uri));
      }
      dereference(schema, lookup, new URL(MAIN_URI));
      if (!assertFormat) {
        for (const name of Object.keys(formats)) {
          Reflect.deleteProperty(format, name);
        }
      }
      try {
        return validate(test.data, schema, draft.name, lookup, false).valid;
      } finally {
        Object.assign(format, formats);
      }
    },
  };
}

async function hyperjump() {
  const modules = {};
  for (const draft of DRAFTS) {
    modules[draft.name] = await import(
      `@hyperjump/json-schema/draft-${draft.name === '7' ? '07' : draft.name === '4' ? '04' : draft.name}`
    );
  }
  // Format checkers are registered by this module (README: "Format validation").
  const formatsLoaded = await import('@hyperjump/json-schema/formats').then(
    () => true,
    () => false,
  );
  const experimental = await import('@hyperjump/json-schema/experimental').catch(() => ({}));
  const setFormat =
    typeof experimental.setShouldValidateFormat === 'function'
      ? experimental.setShouldValidateFormat
      : typeof modules['2020-12'].setShouldValidateFormat === 'function'
        ? modules['2020-12'].setShouldValidateFormat
        : null;
  const formatNote = `hyperjump formats module: ${formatsLoaded ? 'loaded' : 'missing'}; switch: ${setFormat ? 'setShouldValidateFormat' : 'none found'}`;
  console.log(formatNote);
  if (process.env.GITHUB_ACTIONS) {
    console.log(`::notice title=Validator comparison::${formatNote}`);
  }
  let counter = 0;
  return {
    name: '@hyperjump/json-schema',
    async run(draft, testCase, test) {
      const api = modules[draft.name];
      const assertFormat = testCase.tags?.includes('format-assertion') ?? false;
      setFormat?.(assertFormat);
      counter += 1;
      const mainUri = `https://braceglass.invalid/schemas/case-${counter}.json`;
      const registered = [];
      try {
        for (const [uri, external] of Object.entries(testCase.externalSchemas ?? {})) {
          api.registerSchema(clone(external), uri, draft.dialect);
          registered.push(uri);
        }
        api.registerSchema(clone(testCase.schema), mainUri, draft.dialect);
        registered.push(mainUri);
        const output = await api.validate(mainUri, test.data);
        return output.valid;
      } finally {
        for (const uri of registered) {
          try {
            api.unregisterSchema(uri);
          } catch {
            // Already gone.
          }
        }
      }
    },
  };
}

const validators = [await cfworker()];
try {
  validators.push(await hyperjump());
} catch (error) {
  console.log(`@hyperjump/json-schema is not installed or failed to load: ${String(error)}`);
}

for (const validator of validators) {
  for (const draft of DRAFTS) {
    const counts = Object.fromEntries(
      GROUPS.map((group) => [group, { total: 0, passed: 0, errors: 0 }]),
    );
    const started = Date.now();
    for (const { testCase, group } of cases(draft)) {
      for (const test of testCase.tests) {
        const entry = counts[group];
        entry.total += 1;
        try {
          if ((await validator.run(draft, testCase, test)) === test.valid) {
            entry.passed += 1;
          }
        } catch {
          entry.errors += 1;
        }
      }
    }
    const ms = Math.round(Date.now() - started);
    const summary = GROUPS.map(
      (group) =>
        `${group} ${counts[group].passed}/${counts[group].total}` +
        (counts[group].errors ? ` (${counts[group].errors} threw)` : ''),
    ).join(', ');
    const line = `${validator.name} draft ${draft.name}: ${summary}; ${ms} ms`;
    console.log(line);
    if (process.env.GITHUB_ACTIONS) {
      console.log(`::notice title=Validator comparison::${line}`);
    }
  }
}
