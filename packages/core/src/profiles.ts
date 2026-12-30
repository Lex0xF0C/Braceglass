/**
 * Domain profiles (plan: M4 "Domain profiles", P2): recognizes CSAF 2.x, SARIF 2.1, CycloneDX, and
 * SPDX documents by their own marker members and summarizes them with a few facts, each with the
 * JSON Pointer it came from.
 *
 * No schema is bundled: their redistribution terms are not verified (AGENTS.md §4.1), so users load
 * the official schema themselves and validate in the Schema tab.
 */

import { keyOf, resolvePointer } from './navigate';
import { NodeKind, decodeStringContent, type JsonIndex } from './parse';

export type ProfileId = 'csaf' | 'sarif' | 'cyclonedx' | 'spdx';

/** One fact about a recognized document. */
export interface ProfileFact {
  /** Message key suffix: `profile.fact.<key>`. */
  readonly key: string;
  /** Text from the document (shortened) or a count. */
  readonly value: string | number;
  /** Where the fact comes from, to reveal it; null for facts gathered from many places. */
  readonly pointer: string | null;
}

export interface ProfileMatch {
  readonly id: ProfileId;
  /** Version as the document states it, for example `2.0`, `2.1.0`, or `1.6`. */
  readonly version: string;
  /** The document's `$schema` member, when it has one (never fetched). */
  readonly declaredSchema: string | null;
  readonly facts: readonly ProfileFact[];
}

const MAX_TEXT = 200;
/** Values visited at most when counting inside a subtree. */
const MAX_WALK = 2_000_000;

function shorten(text: string): string {
  return text.length > MAX_TEXT ? `${text.slice(0, MAX_TEXT - 1)}…` : text;
}

class Reader {
  readonly index: JsonIndex;
  readonly source: string;

  constructor(index: JsonIndex, source: string) {
    this.index = index;
    this.source = source;
  }

  node(pointer: string): number | null {
    return resolvePointer(this.index, this.source, pointer);
  }

  string(pointer: string): string | null {
    const id = this.node(pointer);
    return id === null ? null : this.stringAt(id);
  }

  stringAt(id: number): string | null {
    if (this.index.kind[id] !== NodeKind.String) {
      return null;
    }
    const start = this.index.start[id] ?? 0;
    const end = this.index.end[id] ?? start;
    return decodeStringContent(this.source.slice(start + 1, end - 1));
  }

  /** Item count of the array at `pointer`, or null when there is no array. */
  length(pointer: string): number | null {
    const id = this.node(pointer);
    return id !== null && this.index.kind[id] === NodeKind.Array
      ? (this.index.childCount[id] ?? 0)
      : null;
  }

  children(id: number): number[] {
    const first = this.index.childStart[id] ?? 0;
    return Array.from(
      this.index.children.subarray(first, first + (this.index.childCount[id] ?? 0)),
    );
  }

  /** Calls `visit` for every descendant of `id` (ids follow their ancestor in document order). */
  descendants(id: number, visit: (descendant: number) => void): void {
    const end = this.index.end[id] ?? 0;
    const limit = Math.min(this.index.count, id + 1 + MAX_WALK);
    for (let k = id + 1; k < limit && (this.index.start[k] ?? end) < end; k += 1) {
      visit(k);
    }
  }
}

function pushText(facts: ProfileFact[], reader: Reader, key: string, pointer: string): void {
  const value = reader.string(pointer);
  if (value !== null && value !== '') {
    facts.push({ key, value: shorten(value), pointer });
  }
}

function pushLength(facts: ProfileFact[], reader: Reader, key: string, pointer: string): void {
  const value = reader.length(pointer);
  if (value !== null) {
    facts.push({ key, value, pointer });
  }
}

function csaf(reader: Reader, version: string): ProfileMatch {
  const facts: ProfileFact[] = [];
  pushText(facts, reader, 'title', '/document/title');
  pushText(facts, reader, 'category', '/document/category');
  pushText(facts, reader, 'publisher', '/document/publisher/name');
  pushText(facts, reader, 'trackingId', '/document/tracking/id');
  pushText(facts, reader, 'trackingVersion', '/document/tracking/version');
  pushText(facts, reader, 'trackingStatus', '/document/tracking/status');
  pushText(facts, reader, 'released', '/document/tracking/current_release_date');
  const tree = reader.node('/product_tree');
  if (tree !== null) {
    let products = 0;
    reader.descendants(tree, (id) => {
      if (keyOf(reader.index, reader.source, id) === 'product_id' && reader.stringAt(id) !== null) {
        products += 1;
      }
    });
    facts.push({ key: 'products', value: products, pointer: '/product_tree' });
  }
  pushLength(facts, reader, 'vulnerabilities', '/vulnerabilities');
  return { id: 'csaf', version, declaredSchema: reader.string('/$schema'), facts };
}

function sarif(reader: Reader, version: string): ProfileMatch {
  const facts: ProfileFact[] = [];
  const runs = reader.node('/runs');
  pushLength(facts, reader, 'runs', '/runs');
  const tools = new Set<string>();
  const levels = { error: 0, warning: 0, note: 0, none: 0, unset: 0 };
  let results = 0;
  const runCount = runs === null ? 0 : (reader.index.childCount[runs] ?? 0);
  for (let position = 0; position < runCount; position += 1) {
    const tool = reader.string(`/runs/${position}/tool/driver/name`);
    if (tool !== null) {
      tools.add(tool);
    }
    const list = reader.node(`/runs/${position}/results`);
    if (list === null || reader.index.kind[list] !== NodeKind.Array) {
      continue;
    }
    for (const result of reader.children(list)) {
      results += 1;
      let level: string | null = null;
      for (const member of reader.children(result)) {
        if (keyOf(reader.index, reader.source, member) === 'level') {
          level = reader.stringAt(member);
        }
      }
      if (level === 'error' || level === 'warning' || level === 'note' || level === 'none') {
        levels[level] += 1;
      } else {
        levels.unset += 1;
      }
    }
  }
  if (tools.size > 0) {
    facts.push({ key: 'tools', value: shorten([...tools].slice(0, 5).join(', ')), pointer: null });
  }
  facts.push({ key: 'results', value: results, pointer: null });
  for (const level of ['error', 'warning', 'note', 'none', 'unset'] as const) {
    if (levels[level] > 0) {
      facts.push({ key: `level.${level}`, value: levels[level], pointer: null });
    }
  }
  return { id: 'sarif', version, declaredSchema: reader.string('/$schema'), facts };
}

function cyclonedx(reader: Reader, version: string): ProfileMatch {
  const facts: ProfileFact[] = [];
  pushText(facts, reader, 'serialNumber', '/serialNumber');
  pushText(facts, reader, 'component', '/metadata/component/name');
  pushText(facts, reader, 'created', '/metadata/timestamp');
  pushLength(facts, reader, 'components', '/components');
  const top = reader.node('/components');
  if (top !== null && reader.index.kind[top] === NodeKind.Array) {
    // Components can nest under `components` of other components.
    let all = 0;
    reader.descendants(top, (id) => {
      const parent = reader.index.parent[id] ?? -1;
      if (
        reader.index.kind[id] === NodeKind.Object &&
        parent >= 0 &&
        (parent === top || keyOf(reader.index, reader.source, parent) === 'components')
      ) {
        all += 1;
      }
    });
    facts.push({ key: 'allComponents', value: all, pointer: null });
  }
  pushLength(facts, reader, 'services', '/services');
  pushLength(facts, reader, 'dependencies', '/dependencies');
  pushLength(facts, reader, 'vulnerabilities', '/vulnerabilities');
  return { id: 'cyclonedx', version, declaredSchema: reader.string('/$schema'), facts };
}

function spdx2(reader: Reader, version: string): ProfileMatch {
  const facts: ProfileFact[] = [];
  pushText(facts, reader, 'name', '/name');
  pushText(facts, reader, 'namespace', '/documentNamespace');
  pushText(facts, reader, 'created', '/creationInfo/created');
  pushText(facts, reader, 'dataLicense', '/dataLicense');
  pushLength(facts, reader, 'packages', '/packages');
  pushLength(facts, reader, 'files', '/files');
  pushLength(facts, reader, 'relationships', '/relationships');
  return { id: 'spdx', version, declaredSchema: reader.string('/$schema'), facts };
}

function spdx3(reader: Reader): ProfileMatch {
  const facts: ProfileFact[] = [];
  pushLength(facts, reader, 'elements', '/@graph');
  return { id: 'spdx', version: '3', declaredSchema: reader.string('/$schema'), facts };
}

/** Recognizes the document's profile, or returns null. JSON Lines are never matched. */
export function detectProfile(index: JsonIndex, source: string): ProfileMatch | null {
  if (index.synthetic || index.kind[index.root] !== NodeKind.Object) {
    return null;
  }
  const reader = new Reader(index, source);
  const csafVersion = reader.string('/document/csaf_version');
  if (csafVersion !== null && /^2\.\d+$/.test(csafVersion)) {
    return csaf(reader, csafVersion);
  }
  if (reader.string('/bomFormat') === 'CycloneDX') {
    return cyclonedx(reader, reader.string('/specVersion') ?? '');
  }
  const spdxVersion = reader.string('/spdxVersion');
  if (spdxVersion !== null && /^SPDX-2\.\d+$/.test(spdxVersion)) {
    return spdx2(reader, spdxVersion.slice(5));
  }
  const sarifVersion = reader.string('/version');
  if (
    sarifVersion !== null &&
    /^2\.1\.\d+$/.test(sarifVersion) &&
    reader.length('/runs') !== null
  ) {
    return sarif(reader, sarifVersion);
  }
  const context = reader.node('/@context');
  if (context !== null && reader.length('/@graph') !== null) {
    const contexts =
      reader.index.kind[context] === NodeKind.Array
        ? reader.children(context).map((id) => reader.stringAt(id))
        : [reader.stringAt(context)];
    if (contexts.some((value) => value !== null && /^https:\/\/spdx\.org\/rdf\/3\./.test(value))) {
      return spdx3(reader);
    }
  }
  return null;
}
