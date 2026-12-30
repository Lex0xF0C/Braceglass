import { describe, expect, it } from 'vitest';
import { readHandoffMessage } from './handoff';

describe('readHandoffMessage', () => {
  const valid = {
    type: 'braceglass:open',
    version: 1,
    name: 'a.json',
    mediaType: 'application/json',
    text: '{}',
  };

  it('accepts JSON and XML documents', () => {
    expect(readHandoffMessage(valid)).toEqual({
      name: 'a.json',
      mediaType: 'application/json',
      text: '{}',
      mapping: null,
    });
    expect(
      readHandoffMessage({
        ...valid,
        name: 'dir/b.xml',
        mediaType: 'application/xml',
        text: '<a/>',
      }),
    ).toEqual({ name: 'dir_b.xml', mediaType: 'application/xml', text: '<a/>', mapping: 'jsonml' });
    expect(
      readHandoffMessage({ ...valid, mediaType: 'application/xml', mapping: 'xpath' }),
    ).toMatchObject({
      mapping: 'xpath',
    });
  });

  it('refuses anything else', () => {
    for (const data of [
      null,
      'text',
      { ...valid, type: 'other' },
      { ...valid, version: 2 },
      { ...valid, name: '' },
      { ...valid, mediaType: 'text/html' },
      { ...valid, text: 1 },
      { ...valid, mapping: 'other' },
    ]) {
      expect(readHandoffMessage(data)).toBeNull();
    }
  });
});
