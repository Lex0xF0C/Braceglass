/**
 * Schema reading (plan: "Schema reading", P1): the `$ref` graph, the definitions list, and the
 * required-property table of the schema files the user loaded.
 *
 * References are resolved the way the validator registers files (ADR-0006): a file is known under
 * its `$id` (or draft-04 `id`) or its local retrieval URI, embedded resources under their own
 * `$id`, and fragments are JSON Pointers or anchors. Nothing is fetched; a reference to any other
 * document is listed as unresolved.
 *
 * Only subschemas reached through applicator keywords are walked, so a property named `$ref`
 * inside `properties` is a property name, not a reference.
 */

import { localSchemaUri, type LoadedSchema } from './validate';

export interface SchemaDefinition {
  /** Index of the file in the loaded list. */
  readonly file: number;
  readonly pointer: string;
  readonly name: string;
  readonly title: string | null;
  readonly type: string | null;
  /** References that point at this definition or inside it. */
  readonly referencedBy: number;
}

export type RefKeyword = '$ref' | '$dynamicRef' | '$recursiveRef';

export interface SchemaReference {
  readonly file: number;
  /** Pointer of the schema object that holds the keyword. */
  readonly pointer: string;
  readonly keyword: RefKeyword;
  readonly value: string;
  /** Resolved target, or null. */
  readonly target: { readonly file: number; readonly pointer: string } | null;
  /** Why the target is null: another document that is not loaded, or no such location. */
  readonly unresolved: 'not-loaded' | 'no-target' | 'invalid' | null;
  /** Graph node that holds the reference, and the node of its target. */
  readonly from: number;
  readonly to: number | null;
}

export interface SchemaGraphNode {
  readonly file: number;
  /** `''` for a file's root, else the definition's pointer. */
  readonly pointer: string;
  /** File name for a root, definition name otherwise. */
  readonly label: string;
  readonly kind: 'file' | 'definition';
}

export interface SchemaGraphEdge {
  readonly from: number;
  readonly to: number;
  /** References between the two nodes. */
  readonly count: number;
}

export interface RequiredRow {
  readonly file: number;
  /** Pointer of the schema object with `properties`. */
  readonly pointer: string;
  /** Graph node of that schema (its definition or file). */
  readonly owner: number;
  readonly property: string;
  readonly required: boolean;
  readonly type: string | null;
  /** `$ref` of the property's schema, as written. */
  readonly ref: string | null;
}

export interface SchemaMap {
  readonly files: readonly { readonly name: string; readonly uri: string }[];
  readonly nodes: readonly SchemaGraphNode[];
  readonly edges: readonly SchemaGraphEdge[];
  readonly definitions: readonly SchemaDefinition[];
  readonly references: readonly SchemaReference[];
  readonly required: readonly RequiredRow[];
  /** Names in a schema's `required` without a matching entry in its `properties`. */
  readonly requiredOnly: number;
  /** True when a limit was reached and the lists are incomplete. */
  readonly truncated: boolean;
}

export interface SchemaMapOptions {
  readonly maxReferences?: number;
  readonly maxRows?: number;
}

const SINGLE = [
  'additionalItems',
  'additionalProperties',
  'contains',
  'propertyNames',
  'not',
  'if',
  'then',
  'else',
  'unevaluatedItems',
  'unevaluatedProperties',
  'contentSchema',
];
const LISTS = ['allOf', 'anyOf', 'oneOf', 'prefixItems'];
const MAPS = ['properties', 'patternProperties', '$defs', 'definitions', 'dependentSchemas'];

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

function isObject(value: unknown): value is Record<string, Json> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function token(name: string): string {
  return name.replace(/~/g, '~0').replace(/\//g, '~1');
}

function idOf(schema: Record<string, Json>): string | null {
  const id = schema['$id'];
  if (typeof id === 'string') {
    return id;
  }
  const legacy = schema['id'];
  return typeof legacy === 'string' ? legacy : null;
}

function typeText(value: Json | undefined): string | null {
  if (typeof value === 'string') {
    return value;
  }
  if (Array.isArray(value) && value.every((entry) => typeof entry === 'string')) {
    return value.join(', ');
  }
  return null;
}

/** Splits a URI into the document part and the decoded fragment (`null` without `#`). */
function splitUri(uri: string): { document: string; fragment: string | null } {
  const hash = uri.indexOf('#');
  if (hash < 0) {
    return { document: uri, fragment: null };
  }
  let fragment = uri.slice(hash + 1);
  try {
    fragment = decodeURIComponent(fragment);
  } catch {
    // Keep the raw fragment; it will not resolve.
  }
  return { document: uri.slice(0, hash), fragment };
}

function resolvePointerIn(root: Json, pointer: string): boolean {
  if (pointer === '') {
    return true;
  }
  let current: Json | undefined = root;
  for (const raw of pointer.slice(1).split('/')) {
    const part = raw.replace(/~1/g, '/').replace(/~0/g, '~');
    if (Array.isArray(current)) {
      current = /^(0|[1-9]\d*)$/.test(part) ? current[Number(part)] : undefined;
    } else if (isObject(current)) {
      current = Object.prototype.hasOwnProperty.call(current, part) ? current[part] : undefined;
    } else {
      return false;
    }
    if (current === undefined) {
      return false;
    }
  }
  return true;
}

interface Visit {
  readonly value: Json;
  readonly file: number;
  readonly pointer: string;
  readonly base: string;
  /** Graph node of the nearest enclosing definition (or the file). */
  readonly node: number;
}

/** Reads the loaded schema files into a reference graph, definitions, and required properties. */
export function readSchemas(
  schemas: readonly LoadedSchema[],
  options: SchemaMapOptions = {},
): SchemaMap {
  const maxReferences = options.maxReferences ?? 5000;
  const maxRows = options.maxRows ?? 5000;
  let truncated = false;
  const files = schemas.map((schema) => {
    const retrieval = schema.uri ?? localSchemaUri(schema.name);
    const id = isObject(schema.value) ? idOf(schema.value as Record<string, Json>) : null;
    let uri = retrieval;
    if (id !== null && !id.startsWith('#')) {
      try {
        uri = splitUri(new URL(id, retrieval).href).document;
      } catch {
        uri = retrieval;
      }
    }
    return { name: schema.name, uri, retrieval };
  });

  const nodes: SchemaGraphNode[] = schemas.map((schema, file) => ({
    file,
    pointer: '',
    label: schema.name,
    kind: 'file',
  }));
  /** Resources by document URI: file and pointer of the resource root. */
  const resources = new Map<string, { file: number; pointer: string }>();
  /** Anchors by "documentUri#name". */
  const anchors = new Map<string, { file: number; pointer: string }>();
  /** Definition nodes per file, longest pointer first, for mapping targets to nodes. */
  const definitionNodes: { file: number; pointer: string; node: number }[] = [];
  const definitions: Omit<SchemaDefinition, 'referencedBy'>[] = [];
  const pendingRefs: Omit<SchemaReference, 'target' | 'unresolved' | 'to'>[] = [];
  /** Base URI in effect at each pending reference. */
  const refBases: string[] = [];
  const required: RequiredRow[] = [];
  let requiredOnly = 0;

  files.forEach((file, index) => {
    resources.set(file.uri, { file: index, pointer: '' });
    resources.set(file.retrieval, { file: index, pointer: '' });
  });

  // Pass 1: walk every subschema, recording resources, anchors, definitions, references, rows.
  for (let file = 0; file < schemas.length; file += 1) {
    const root = schemas[file]?.value as Json;
    const fileUri = files[file]?.uri ?? '';
    const stack: Visit[] = [{ value: root, file, pointer: '', base: fileUri, node: file }];
    while (stack.length > 0) {
      const visit = stack.pop() as Visit;
      if (!isObject(visit.value)) {
        continue;
      }
      const schema = visit.value;
      let base = visit.base;
      const id = idOf(schema);
      if (id !== null) {
        if (id.startsWith('#')) {
          // draft-04 and draft-07 plain-name fragments.
          anchors.set(`${base}${id}`, { file, pointer: visit.pointer });
        } else if (visit.pointer !== '') {
          try {
            base = splitUri(new URL(id, base).href).document;
            resources.set(base, { file, pointer: visit.pointer });
          } catch {
            // An invalid $id leaves the base unchanged.
          }
        }
      }
      for (const keyword of ['$anchor', '$dynamicAnchor']) {
        const anchor = schema[keyword];
        if (typeof anchor === 'string') {
          anchors.set(`${base}#${anchor}`, { file, pointer: visit.pointer });
        }
      }
      for (const keyword of ['$ref', '$dynamicRef', '$recursiveRef'] as const) {
        const value = schema[keyword];
        if (typeof value === 'string') {
          if (pendingRefs.length >= maxReferences) {
            truncated = true;
          } else {
            pendingRefs.push({
              file,
              pointer: visit.pointer,
              keyword,
              value,
              from: visit.node,
            });
            refBases.push(base);
          }
        }
      }
      const properties = schema['properties'];
      if (isObject(properties)) {
        const names = Array.isArray(schema['required'])
          ? new Set(
              schema['required'].filter((entry): entry is string => typeof entry === 'string'),
            )
          : new Set<string>();
        for (const [property, sub] of Object.entries(properties)) {
          if (required.length >= maxRows) {
            truncated = true;
            break;
          }
          required.push({
            file,
            pointer: visit.pointer,
            owner: visit.node,
            property,
            required: names.has(property),
            type: isObject(sub) ? typeText(sub['type']) : null,
            ref: isObject(sub) && typeof sub['$ref'] === 'string' ? sub['$ref'] : null,
          });
          names.delete(property);
        }
        requiredOnly += names.size;
      }

      const children: Visit[] = [];
      const push = (value: Json | undefined, pointer: string, node = visit.node) => {
        if (value !== undefined) {
          children.push({ value, file, pointer, base, node });
        }
      };
      for (const keyword of SINGLE) {
        push(schema[keyword], `${visit.pointer}/${token(keyword)}`);
      }
      const items = schema['items'];
      if (Array.isArray(items)) {
        items.forEach((item, position) => push(item, `${visit.pointer}/items/${position}`));
      } else {
        push(items, `${visit.pointer}/items`);
      }
      for (const keyword of LISTS) {
        const list = schema[keyword];
        if (Array.isArray(list)) {
          list.forEach((item, position) => push(item, `${visit.pointer}/${keyword}/${position}`));
        }
      }
      for (const keyword of MAPS) {
        const map = schema[keyword];
        if (!isObject(map)) {
          continue;
        }
        for (const [name, sub] of Object.entries(map)) {
          const pointer = `${visit.pointer}/${token(keyword)}/${token(name)}`;
          if (keyword === '$defs' || keyword === 'definitions') {
            const node = nodes.length;
            nodes.push({ file, pointer, label: name, kind: 'definition' });
            definitionNodes.push({ file, pointer, node });
            definitions.push({
              file,
              pointer,
              name,
              title: isObject(sub) && typeof sub['title'] === 'string' ? sub['title'] : null,
              type: isObject(sub) ? typeText(sub['type']) : null,
            });
            push(sub, pointer, node);
          } else {
            push(sub, pointer);
          }
        }
      }
      const dependencies = schema['dependencies'];
      if (isObject(dependencies)) {
        for (const [name, sub] of Object.entries(dependencies)) {
          if (isObject(sub) || typeof sub === 'boolean') {
            push(sub, `${visit.pointer}/dependencies/${token(name)}`);
          }
        }
      }
      // Document order: push in reverse.
      for (let k = children.length - 1; k >= 0; k -= 1) {
        stack.push(children[k] as Visit);
      }
    }
  }

  definitionNodes.sort((a, b) => b.pointer.length - a.pointer.length);
  const nodeFor = (file: number, pointer: string): number => {
    for (const entry of definitionNodes) {
      if (
        entry.file === file &&
        (pointer === entry.pointer || pointer.startsWith(`${entry.pointer}/`))
      ) {
        return entry.node;
      }
    }
    return file;
  };

  // Pass 2: resolve references.
  const references: SchemaReference[] = pendingRefs.map((ref, position) => {
    const base = refBases[position] ?? '';
    let absolute: string;
    try {
      absolute = new URL(ref.value, base).href;
    } catch {
      return { ...ref, target: null, unresolved: 'invalid', to: null };
    }
    const { document, fragment } = splitUri(absolute);
    const resource = resources.get(document);
    if (!resource) {
      return { ...ref, target: null, unresolved: 'not-loaded', to: null };
    }
    let target: { file: number; pointer: string } | null = null;
    if (fragment === null || fragment === '' || fragment.startsWith('/')) {
      const pointer = `${resource.pointer}${fragment ?? ''}`;
      const root = schemas[resource.file]?.value as Json;
      target = resolvePointerIn(root, pointer) ? { file: resource.file, pointer } : null;
    } else {
      target = anchors.get(`${document}#${fragment}`) ?? null;
    }
    if (!target) {
      return { ...ref, target: null, unresolved: 'no-target', to: null };
    }
    return { ...ref, target, unresolved: null, to: nodeFor(target.file, target.pointer) };
  });

  const edgeCounts = new Map<string, SchemaGraphEdge>();
  const referencedBy = new Map<number, number>();
  for (const ref of references) {
    if (ref.to === null) {
      continue;
    }
    const key = `${ref.from}>${ref.to}`;
    const edge = edgeCounts.get(key);
    edgeCounts.set(key, { from: ref.from, to: ref.to, count: (edge?.count ?? 0) + 1 });
    referencedBy.set(ref.to, (referencedBy.get(ref.to) ?? 0) + 1);
  }
  const definitionNode = new Map(
    definitionNodes.map((entry) => [`${entry.file}:${entry.pointer}`, entry.node]),
  );

  return {
    files: files.map((file) => ({ name: file.name, uri: file.uri })),
    nodes,
    edges: [...edgeCounts.values()],
    definitions: definitions.map((definition) => ({
      ...definition,
      referencedBy:
        referencedBy.get(definitionNode.get(`${definition.file}:${definition.pointer}`) ?? -1) ?? 0,
    })),
    references,
    required,
    requiredOnly,
    truncated,
  };
}
