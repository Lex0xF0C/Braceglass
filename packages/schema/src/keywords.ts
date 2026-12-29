/**
 * Finds what the validator will not check in a schema (AGENTS.md §8: "State unsupported keywords
 * in the UI instead of ignoring them silently"): keywords that no supported draft defines, and
 * `format` values without a checker.
 */

import { format as formatTable } from '@cfworker/json-schema';

/** Keywords of draft-04, draft-07, 2019-09, and 2020-12 (core, applicator, validation, meta-data). */
const KNOWN_KEYWORDS = new Set([
  '$schema',
  '$id',
  'id',
  '$ref',
  '$anchor',
  '$dynamicRef',
  '$dynamicAnchor',
  '$recursiveRef',
  '$recursiveAnchor',
  '$vocabulary',
  '$comment',
  '$defs',
  'definitions',
  'allOf',
  'anyOf',
  'oneOf',
  'not',
  'if',
  'then',
  'else',
  'dependentSchemas',
  'dependencies',
  'prefixItems',
  'items',
  'additionalItems',
  'contains',
  'properties',
  'patternProperties',
  'additionalProperties',
  'propertyNames',
  'unevaluatedItems',
  'unevaluatedProperties',
  'type',
  'enum',
  'const',
  'multipleOf',
  'maximum',
  'exclusiveMaximum',
  'minimum',
  'exclusiveMinimum',
  'maxLength',
  'minLength',
  'pattern',
  'maxItems',
  'minItems',
  'uniqueItems',
  'maxContains',
  'minContains',
  'maxProperties',
  'minProperties',
  'required',
  'dependentRequired',
  'title',
  'description',
  'default',
  'deprecated',
  'readOnly',
  'writeOnly',
  'examples',
  'format',
  'contentEncoding',
  'contentMediaType',
  'contentSchema',
]);

const SCHEMA_VALUED = [
  'not',
  'if',
  'then',
  'else',
  'additionalItems',
  'contains',
  'additionalProperties',
  'propertyNames',
  'unevaluatedItems',
  'unevaluatedProperties',
  'contentSchema',
];
const SCHEMA_ARRAYS = ['allOf', 'anyOf', 'oneOf', 'prefixItems'];
const SCHEMA_MAPS = ['properties', 'patternProperties', '$defs', 'definitions', 'dependentSchemas'];

export interface SchemaCoverage {
  /** Keywords that no supported draft defines; they are ignored. Sorted, at most 50. */
  readonly unknownKeywords: readonly string[];
  /** `format` values without a checker; they are not asserted. Sorted, at most 50. */
  readonly uncheckedFormats: readonly string[];
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Walks the schema positions of `schemas` (iteratively, bounded) and lists what is not checked. */
export function schemaCoverage(schemas: readonly unknown[], maxNodes = 100_000): SchemaCoverage {
  const unknown = new Set<string>();
  const formats = new Set<string>();
  const stack: unknown[] = [...schemas];
  let visited = 0;
  while (stack.length > 0 && visited < maxNodes) {
    const schema = stack.pop();
    visited += 1;
    if (!isObject(schema)) {
      continue;
    }
    for (const [keyword, value] of Object.entries(schema)) {
      if (!KNOWN_KEYWORDS.has(keyword)) {
        unknown.add(keyword);
        continue;
      }
      if (keyword === 'format' && typeof value === 'string' && !(value in formatTable)) {
        formats.add(value);
      } else if (SCHEMA_VALUED.includes(keyword)) {
        stack.push(value);
      } else if (SCHEMA_ARRAYS.includes(keyword) && Array.isArray(value)) {
        stack.push(...(value as unknown[]));
      } else if (keyword === 'items') {
        if (Array.isArray(value)) {
          stack.push(...(value as unknown[]));
        } else {
          stack.push(value);
        }
      } else if ((SCHEMA_MAPS.includes(keyword) || keyword === 'dependencies') && isObject(value)) {
        stack.push(...Object.values(value));
      }
    }
  }
  const sorted = (set: Set<string>) => [...set].sort().slice(0, 50);
  return { unknownKeywords: sorted(unknown), uncheckedFormats: sorted(formats) };
}
