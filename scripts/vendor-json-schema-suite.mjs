/**
 * Bundles the validation tests of a JSON-Schema-Test-Suite checkout into one JSON file for the
 * conformance tests (tests/conformance/json-schema/suite.json).
 *
 * Usage: node scripts/vendor-json-schema-suite.mjs <path to JSON-Schema-Test-Suite> <commit>
 */

import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [root, commit] = process.argv.slice(2);
if (!root || !commit) {
  console.error('Usage: node scripts/vendor-json-schema-suite.mjs <suite checkout> <commit>');
  process.exit(1);
}

const base = join(root, 'validation', 'tests');
const files = {};
for (const [folder, prefix] of [
  [base, ''],
  [join(base, 'optional'), 'optional/'],
]) {
  for (const name of readdirSync(folder).sort()) {
    if (name.endsWith('.json')) {
      files[`${prefix}${name}`] = JSON.parse(readFileSync(join(folder, name), 'utf8'));
    }
  }
}

const target = new URL('../tests/conformance/json-schema/suite.json', import.meta.url);
writeFileSync(target, `${JSON.stringify({ commit, files })}\n`);
console.log(`Wrote ${Object.keys(files).length} files from ${commit}.`);
