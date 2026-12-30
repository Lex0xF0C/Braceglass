import { describe, expect, it } from 'vitest';
import { parseJson } from './parse';
import { detectProfile } from './profiles';

function detect(value: unknown) {
  const source = typeof value === 'string' ? value : JSON.stringify(value);
  const parsed = parseJson(source, { format: 'auto' });
  if (!parsed.ok) {
    throw new Error('parse failed');
  }
  return detectProfile(parsed.index, source);
}

describe('detectProfile', () => {
  it('recognizes CSAF and counts products and vulnerabilities', () => {
    const match = detect({
      document: {
        category: 'csaf_security_advisory',
        csaf_version: '2.0',
        title: 'Example advisory',
        publisher: { name: 'Example PSIRT', category: 'vendor', namespace: 'https://example.com' },
        tracking: { id: 'EX-2026-001', version: '1', status: 'final' },
      },
      product_tree: {
        branches: [
          {
            category: 'vendor',
            name: 'Example',
            branches: [
              { category: 'product_name', name: 'A', product: { name: 'A', product_id: 'P1' } },
              { category: 'product_name', name: 'B', product: { name: 'B', product_id: 'P2' } },
            ],
          },
        ],
      },
      vulnerabilities: [{ cve: 'CVE-2026-0001' }],
    });
    expect(match).toMatchObject({ id: 'csaf', version: '2.0', declaredSchema: null });
    expect(match?.facts).toEqual([
      { key: 'title', value: 'Example advisory', pointer: '/document/title' },
      { key: 'category', value: 'csaf_security_advisory', pointer: '/document/category' },
      { key: 'publisher', value: 'Example PSIRT', pointer: '/document/publisher/name' },
      { key: 'trackingId', value: 'EX-2026-001', pointer: '/document/tracking/id' },
      { key: 'trackingVersion', value: '1', pointer: '/document/tracking/version' },
      { key: 'trackingStatus', value: 'final', pointer: '/document/tracking/status' },
      { key: 'products', value: 2, pointer: '/product_tree' },
      { key: 'vulnerabilities', value: 1, pointer: '/vulnerabilities' },
    ]);
  });

  it('recognizes SARIF and counts results by level', () => {
    const match = detect({
      $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
      version: '2.1.0',
      runs: [
        {
          tool: { driver: { name: 'lint' } },
          results: [{ level: 'error' }, { level: 'note' }, {}, { level: 'error' }],
        },
        { tool: { driver: { name: 'scan' } }, results: [] },
      ],
    });
    expect(match).toMatchObject({
      id: 'sarif',
      version: '2.1.0',
      declaredSchema: 'https://json.schemastore.org/sarif-2.1.0.json',
    });
    expect(match?.facts).toEqual([
      { key: 'runs', value: 2, pointer: '/runs' },
      { key: 'tools', value: 'lint, scan', pointer: null },
      { key: 'results', value: 4, pointer: null },
      { key: 'level.error', value: 2, pointer: null },
      { key: 'level.note', value: 1, pointer: null },
      { key: 'level.unset', value: 1, pointer: null },
    ]);
  });

  it('recognizes CycloneDX with nested components', () => {
    const match = detect({
      bomFormat: 'CycloneDX',
      specVersion: '1.6',
      metadata: { component: { name: 'app' } },
      components: [{ name: 'a', components: [{ name: 'a1' }, { name: 'a2' }] }, { name: 'b' }],
      dependencies: [],
    });
    expect(match).toMatchObject({ id: 'cyclonedx', version: '1.6' });
    expect(match?.facts).toEqual([
      { key: 'component', value: 'app', pointer: '/metadata/component/name' },
      { key: 'components', value: 2, pointer: '/components' },
      { key: 'allComponents', value: 4, pointer: null },
      { key: 'dependencies', value: 0, pointer: '/dependencies' },
    ]);
  });

  it('recognizes SPDX 2 and 3', () => {
    expect(
      detect({ spdxVersion: 'SPDX-2.3', name: 'doc', packages: [{}, {}], relationships: [{}] }),
    ).toMatchObject({
      id: 'spdx',
      version: '2.3',
      facts: [
        { key: 'name', value: 'doc' },
        { key: 'packages', value: 2 },
        { key: 'relationships', value: 1 },
      ],
    });
    expect(
      detect({ '@context': 'https://spdx.org/rdf/3.0.1/spdx-context.jsonld', '@graph': [{}] }),
    ).toMatchObject({ id: 'spdx', version: '3', facts: [{ key: 'elements', value: 1 }] });
  });

  it('ignores other documents', () => {
    expect(detect({ document: { csaf_version: 'x' } })).toBeNull();
    expect(detect({ version: '2.1.0' })).toBeNull();
    expect(detect([1, 2])).toBeNull();
    expect(detect('{"bomFormat":"CycloneDX"}\n{"a":1}\n')).toBeNull();
  });
});
