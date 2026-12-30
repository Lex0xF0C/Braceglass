import { describe, expect, it } from 'vitest';
import {
  PROJECT_MANIFEST,
  projectArchiveFiles,
  projectFromFiles,
  safeFileName,
  uniqueName,
  type Project,
} from './project';

const PROJECT: Project = {
  name: 'Shop data',
  documents: [
    { name: 'people.json', text: '{"people":[]}', schema: 'people.schema.json' },
    { name: 'notes.jsonc', text: '// x\n{}', schema: null },
  ],
  schemas: [
    { name: 'people.schema.json', text: '{"$ref":"defs.schema.json"}' },
    { name: 'defs.schema.json', text: '{}' },
  ],
  active: 'notes.jsonc',
};

describe('project archive files', () => {
  it('round-trips through the manifest', () => {
    const files = projectArchiveFiles(PROJECT);
    expect(files.map((file) => file.path)).toEqual([
      PROJECT_MANIFEST,
      'documents/people.json',
      'documents/notes.jsonc',
      'schemas/people.schema.json',
      'schemas/defs.schema.json',
    ]);
    expect(JSON.parse(files[0]?.text ?? '')).toMatchObject({
      format: 'braceglass-project',
      version: 1,
      active: 'documents/notes.jsonc',
      documents: [
        { path: 'documents/people.json', schema: 'schemas/people.schema.json' },
        { schema: null },
      ],
    });
    expect(projectFromFiles([...files, { path: 'extra.txt', text: '' }], 'fallback')).toEqual({
      ok: true,
      project: PROJECT,
      skipped: ['extra.txt'],
    });
  });

  it('reads archives without a manifest', () => {
    const result = projectFromFiles(
      [
        { path: 'data/a.json', text: '1' },
        { path: 'b.schema.json', text: '{}' },
        { path: 'other/a.json', text: '2' },
        { path: 'readme.md', text: '' },
      ],
      'archive',
    );
    expect(result).toEqual({
      ok: true,
      project: {
        name: 'archive',
        documents: [
          { name: 'a.json', text: '1', schema: null },
          { name: 'a-2.json', text: '2', schema: null },
        ],
        schemas: [{ name: 'b.schema.json', text: '{}' }],
        active: 'a.json',
      },
      skipped: ['readme.md'],
    });
  });

  it('refuses a broken manifest and empty archives', () => {
    expect(projectFromFiles([{ path: PROJECT_MANIFEST, text: '{"format":"x"}' }], 'p')).toEqual({
      ok: false,
      code: 'invalid-manifest',
    });
    expect(projectFromFiles([{ path: 'readme.md', text: '' }], 'p')).toEqual({
      ok: false,
      code: 'empty',
    });
  });
});

describe('names', () => {
  it('makes safe and unique names', () => {
    expect(safeFileName('a/b\\c.json')).toBe('a_b_c.json');
    expect(safeFileName('..')).toBe('_');
    expect(uniqueName('a.json', new Set(['a.json', 'a-2.json']))).toBe('a-3.json');
    expect(uniqueName('README', new Set(['README']))).toBe('README-2');
  });
});
