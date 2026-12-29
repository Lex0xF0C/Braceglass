/**
 * JSON Schema validation through `@cfworker/json-schema`, an interpreting validator that never
 * compiles code (AGENTS.md CRITICAL rule 1, ADR-0006).
 *
 * References are resolved only among the schema files the user loaded (CRITICAL rule 2): every
 * file is registered under its `$id`, or under a local retrieval URI built from its file name, and
 * a reference that names anything else is reported as unresolved. Nothing is fetched.
 */

import { dereference, format as formatTable, validate } from '@cfworker/json-schema';
import type { OutputUnit, Schema } from '@cfworker/json-schema';
import { DRAFT_TO_VALIDATOR, type SchemaDraft } from './drafts';

/** Base of the retrieval URIs given to loaded files without an `$id`. Never fetched. */
export const LOCAL_SCHEMA_BASE = 'https://braceglass.invalid/schemas/';

export interface LoadedSchema {
  /** File name, used for its local retrieval URI. */
  readonly name: string;
  readonly value: unknown;
  /** Retrieval URI; by default {@link localSchemaUri} of `name`. */
  readonly uri?: string;
}

export interface ValidationIssue {
  /** JSON Pointer (RFC 6901) of the instance location. */
  readonly pointer: string;
  readonly keyword: string;
  /** Location of the failing keyword in the schema, as a URI fragment. */
  readonly keywordLocation: string;
  /** The validator's own message, in English. */
  readonly detail: string;
}

export interface ValidateOptions {
  readonly draft: SchemaDraft;
  /** Treat `format` as an assertion (on) or as an annotation only (off). */
  readonly assertFormat: boolean;
  /** Index of the main schema in `schemas`; the others are only reference targets. */
  readonly main?: number;
}

export type ValidateResult =
  | { readonly ok: true; readonly valid: boolean; readonly issues: readonly ValidationIssue[] }
  | {
      readonly ok: false;
      readonly reason: 'no-schema' | 'unresolved-ref' | 'duplicate-uri' | 'invalid-schema';
      /** The validator's message, in English. */
      readonly detail: string;
    };

/** Retrieval URI of a loaded file: its name under {@link LOCAL_SCHEMA_BASE}. */
export function localSchemaUri(name: string): string {
  return `${LOCAL_SCHEMA_BASE}${encodeURIComponent(name)}`;
}

/** Decodes an instance location such as `#/a/b%20c` to the JSON Pointer `/a/b c`. */
export function instancePointer(location: string): string {
  const fragment = location.startsWith('#') ? location.slice(1) : location;
  try {
    return decodeURIComponent(fragment);
  } catch {
    // A lone surrogate is percent-encoded as three bytes that decodeURIComponent rejects.
    return fragment.replace(/(?:%[0-9A-Fa-f]{2})+/g, (run) => {
      const bytes = run
        .split('%')
        .slice(1)
        .map((hex) => Number.parseInt(hex, 16));
      let out = '';
      let pending: number[] = [];
      const flush = () => {
        out += new TextDecoder().decode(new Uint8Array(pending));
        pending = [];
      };
      for (let i = 0; i < bytes.length; i += 1) {
        const b = bytes[i] ?? 0;
        const next = bytes[i + 1] ?? 0;
        if (b === 0xed && next >= 0xa0 && i + 2 < bytes.length) {
          // The three UTF-8 bytes of a surrogate code unit (CESU-style), as the validator writes it.
          flush();
          out += String.fromCharCode(0xd000 | ((next & 0x3f) << 6) | ((bytes[i + 2] ?? 0) & 0x3f));
          i += 2;
        } else {
          pending.push(b);
        }
      }
      flush();
      return out;
    });
  }
}

const FORMATS = { ...formatTable };

/** Switches format assertion on or off for one synchronous validation. */
function withFormats<T>(assert: boolean, run: () => T): T {
  if (!assert) {
    for (const name of Object.keys(FORMATS)) {
      // The table is shared module state; it is restored in `finally`.
      Reflect.deleteProperty(formatTable, name);
    }
  }
  try {
    return run();
  } finally {
    Object.assign(formatTable, FORMATS);
  }
}

function isSchemaValue(value: unknown): value is Schema | boolean {
  return (
    typeof value === 'boolean' ||
    (typeof value === 'object' && value !== null && !Array.isArray(value))
  );
}

export type ValidatorFailure = Extract<ValidateResult, { ok: false }>;

/** A prepared validator: the schemas are indexed once and can validate many instances. */
export type PreparedValidator =
  { readonly ok: true; readonly run: (instance: unknown) => ValidateResult } | ValidatorFailure;

/**
 * Indexes `schemas` (the validator annotates the schema objects in place) and returns a function
 * that validates an instance against the main schema. Errors list every failing keyword (no short
 * circuit), in the order the validator reports them.
 */
export function prepareValidator(
  schemas: readonly LoadedSchema[],
  options: ValidateOptions,
): PreparedValidator {
  const mainIndex = options.main ?? 0;
  const main = schemas[mainIndex];
  if (!main) {
    return { ok: false, reason: 'no-schema', detail: '' };
  }
  for (const schema of schemas) {
    if (!isSchemaValue(schema.value)) {
      return { ok: false, reason: 'invalid-schema', detail: schema.name };
    }
  }
  const lookup = Object.create(null) as Record<string, Schema | boolean>;
  try {
    // Reference targets first, then the main schema, each under its retrieval URI.
    schemas.forEach((schema, position) => {
      if (position !== mainIndex) {
        dereference(
          schema.value as Schema | boolean,
          lookup,
          new URL(schema.uri ?? localSchemaUri(schema.name)),
        );
      }
    });
    dereference(
      main.value as Schema | boolean,
      lookup,
      new URL(main.uri ?? localSchemaUri(main.name)),
    );
  } catch (error) {
    return {
      ok: false,
      reason: 'duplicate-uri',
      detail: error instanceof Error ? error.message : '',
    };
  }
  const run = (instance: unknown): ValidateResult => {
    try {
      const result = withFormats(options.assertFormat, () =>
        validate(
          instance,
          main.value as Schema | boolean,
          DRAFT_TO_VALIDATOR[options.draft],
          lookup,
          false,
        ),
      );
      return {
        ok: true,
        valid: result.valid,
        issues: result.errors.map((unit: OutputUnit) => ({
          pointer: instancePointer(unit.instanceLocation),
          keyword: unit.keyword,
          keywordLocation: unit.keywordLocation,
          detail: unit.error,
        })),
      };
    } catch (error) {
      // The validator appends the list of known schemas after the first line.
      const detail = (error instanceof Error ? error.message : String(error)).split('\n')[0] ?? '';
      return {
        ok: false,
        reason: /\$ref|\$dynamicRef|\$recursiveRef|unresolved/i.test(detail)
          ? 'unresolved-ref'
          : 'invalid-schema',
        detail,
      };
    }
  };
  return { ok: true, run };
}

/** Validates one instance; see {@link prepareValidator}. */
export function validateInstance(
  instance: unknown,
  schemas: readonly LoadedSchema[],
  options: ValidateOptions,
): ValidateResult {
  const prepared = prepareValidator(schemas, options);
  return prepared.ok ? prepared.run(instance) : prepared;
}

/** Keywords whose error only summarizes errors of their subschemas. */
const SUMMARY_KEYWORDS = new Set([
  'properties',
  'patternProperties',
  'additionalProperties',
  'items',
  'prefixItems',
  'additionalItems',
  'contains',
  'allOf',
  'anyOf',
  'oneOf',
  'if',
  'then',
  'else',
  'not',
  'dependentSchemas',
  'dependencies',
  'propertyNames',
  'unevaluatedProperties',
  'unevaluatedItems',
  '$ref',
  '$dynamicRef',
  '$recursiveRef',
]);

/**
 * Splits issues into the specific ones and the summaries of combining keywords (for example
 * `properties` failing because one property's `type` failed), which repeat what a deeper issue
 * already says.
 */
export function splitSummaryIssues(issues: readonly ValidationIssue[]): {
  readonly specific: readonly ValidationIssue[];
  readonly summaries: number;
} {
  // Sorted locations: the first location not below `prefix` starts with it if any location does.
  const locations = issues.map((issue) => issue.keywordLocation).sort();
  const hasDeeper = (prefix: string): boolean => {
    let lo = 0;
    let hi = locations.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if ((locations[mid] ?? '') < prefix) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }
    return (locations[lo] ?? '').startsWith(prefix);
  };
  const specific: ValidationIssue[] = [];
  let summaries = 0;
  for (const issue of issues) {
    const summarized =
      SUMMARY_KEYWORDS.has(issue.keyword) && hasDeeper(`${issue.keywordLocation}/`);
    if (summarized) {
      summaries += 1;
    } else {
      specific.push(issue);
    }
  }
  return { specific, summaries };
}
