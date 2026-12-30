import { describe, expect, it } from 'vitest';
import { readSchemas } from './map';

describe('readSchemas', () => {
  it('builds the reference graph across files by local file name', () => {
    const map = readSchemas([
      {
        name: 'people.schema.json',
        value: {
          type: 'object',
          required: ['people', 'owner'],
          properties: {
            people: { type: 'array', items: { $ref: 'defs.schema.json#/$defs/person' } },
            $ref: { type: 'string' },
          },
        },
      },
      {
        name: 'defs.schema.json',
        value: {
          $defs: {
            person: {
              title: 'Person',
              type: 'object',
              required: ['name'],
              properties: {
                name: { type: 'string' },
                friend: { $ref: '#/$defs/person' },
                home: { $ref: '#/$defs/address/properties/city' },
              },
            },
            address: { type: 'object', properties: { city: { type: ['string', 'null'] } } },
          },
        },
      },
    ]);
    expect(map.nodes.map((node) => [node.kind, node.label, node.pointer])).toEqual([
      ['file', 'people.schema.json', ''],
      ['file', 'defs.schema.json', ''],
      ['definition', 'person', '/$defs/person'],
      ['definition', 'address', '/$defs/address'],
    ]);
    expect(map.references.map((ref) => [ref.pointer, ref.from, ref.to, ref.unresolved])).toEqual([
      ['/properties/people/items', 0, 2, null],
      ['/$defs/person/properties/friend', 2, 2, null],
      ['/$defs/person/properties/home', 2, 3, null],
    ]);
    expect(map.edges).toEqual([
      { from: 0, to: 2, count: 1 },
      { from: 2, to: 2, count: 1 },
      { from: 2, to: 3, count: 1 },
    ]);
    expect(map.definitions).toEqual([
      {
        file: 1,
        pointer: '/$defs/person',
        name: 'person',
        title: 'Person',
        type: 'object',
        referencedBy: 2,
      },
      {
        file: 1,
        pointer: '/$defs/address',
        name: 'address',
        title: null,
        type: 'object',
        referencedBy: 1,
      },
    ]);
    // A property named "$ref" is a property, not a reference.
    expect(
      map.required.map((row) => [row.owner, row.property, row.required, row.type, row.ref]),
    ).toEqual([
      [0, 'people', true, 'array', null],
      [0, '$ref', false, 'string', null],
      [2, 'name', true, 'string', null],
      [2, 'friend', false, null, '#/$defs/person'],
      [2, 'home', false, null, '#/$defs/address/properties/city'],
      [3, 'city', false, 'string, null', null],
    ]);
    expect(map.requiredOnly).toBe(1);
  });

  it('resolves $id, embedded resources, and anchors, and never fetches', () => {
    const map = readSchemas([
      {
        name: 'main.json',
        value: {
          $id: 'https://example.org/schemas/main.json',
          allOf: [
            { $ref: 'item.json' },
            { $ref: 'https://example.org/schemas/main.json#tag' },
            { $ref: 'https://other.example/unknown.json' },
            { $ref: '#/$defs/missing' },
          ],
          $defs: {
            item: { $id: 'item.json', type: 'object' },
            tag: { $anchor: 'tag', type: 'string' },
            old: { id: '#legacy' },
          },
          oneOf: [{ $ref: '#legacy' }],
        },
      },
    ]);
    expect(map.files[0]?.uri).toBe('https://example.org/schemas/main.json');
    expect(
      map.references.map((ref) => [ref.value, ref.target?.pointer ?? null, ref.unresolved]),
    ).toEqual([
      ['item.json', '/$defs/item', null],
      ['https://example.org/schemas/main.json#tag', '/$defs/tag', null],
      ['https://other.example/unknown.json', null, 'not-loaded'],
      ['#/$defs/missing', null, 'no-target'],
      ['#legacy', '/$defs/old', null],
    ]);
  });

  it('stops at the reference limit', () => {
    const map = readSchemas(
      [{ name: 'a.json', value: { allOf: [{ $ref: '#' }, { $ref: '#' }, { $ref: '#' }] } }],
      { maxReferences: 2 },
    );
    expect(map.references).toHaveLength(2);
    expect(map.truncated).toBe(true);
  });
});
