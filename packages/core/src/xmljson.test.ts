import { describe, expect, it } from 'vitest';
import { parseJson } from './parse';
import { parseXml } from './xml';
import { FN_NAMESPACE, jsonToXml, xmlToJson, type XmlToJsonOptions } from './xmljson';

function toXml(source: string, indent = 2) {
  const parsed = parseJson(source, { format: 'auto' });
  if (!parsed.ok) {
    throw new Error('parse failed');
  }
  return jsonToXml(parsed.index, source, { indent });
}

function toJson(source: string, options: Partial<XmlToJsonOptions> = {}) {
  return xmlToJson(source, { mapping: 'xpath', indent: 0, ...options });
}

function roundTrip(source: string): string {
  const back = toJson(toXml(source).xml);
  if (!back.ok) {
    throw new Error(`conversion failed: ${back.code}`);
  }
  return back.json.trim();
}

describe('parseXml', () => {
  it('parses elements, attributes, text, and references', () => {
    const result = parseXml('<?xml version="1.0"?><a x="1 &amp; 2"><b>t&lt;&#x41;&#66;</b></a>');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.root.name).toBe('a');
    expect(result.root.attributes).toEqual([{ name: 'x', value: '1 & 2' }]);
    const b = result.root.children[0];
    expect(b?.type === 'element' && b.children[0]).toMatchObject({ type: 'text', value: 't<AB' });
  });

  it('normalizes line ends and attribute white space', () => {
    const result = parseXml('<a v="x\ty&#xA;z">l1\r\nl2\rl3&#xD;</a>');
    if (!result.ok) throw new Error(result.code);
    expect(result.root.attributes[0]?.value).toBe('x y\nz');
    expect(result.root.children[0]).toMatchObject({ value: 'l1\nl2\nl3\r' });
  });

  it('keeps CDATA, counts prolog comments and instructions', () => {
    const result = parseXml('<!-- c --><?pi x?><!DOCTYPE a SYSTEM "a.dtd"><a><![CDATA[<x>&]]></a>');
    if (!result.ok) throw new Error(result.code);
    expect(result.prologComments).toBe(1);
    expect(result.prologInstructions).toBe(1);
    expect(result.doctype).toBe(true);
    expect(result.root.children[0]).toMatchObject({ type: 'text', value: '<x>&', cdata: true });
  });

  it('refuses internal subsets and unknown entities', () => {
    expect(parseXml('<!DOCTYPE a [<!ENTITY e "x">]><a>&e;</a>')).toMatchObject({
      ok: false,
      code: 'dtd-unsupported',
    });
    expect(parseXml('<a>&e;</a>')).toMatchObject({
      ok: false,
      code: 'undefined-entity',
      name: 'e',
    });
  });

  it('reports well-formedness errors with offsets', () => {
    expect(parseXml('<a><b></a>')).toMatchObject({ ok: false, code: 'mismatched-tag', offset: 6 });
    expect(parseXml('<a x="1" x="2"/>')).toMatchObject({ ok: false, code: 'duplicate-attribute' });
    expect(parseXml('<a/><b/>')).toMatchObject({ ok: false, code: 'content-after-root' });
    expect(parseXml('x<a/>')).toMatchObject({ ok: false, code: 'text-outside-root' });
    expect(parseXml('<a>')).toMatchObject({ ok: false, code: 'unexpected-end' });
    expect(parseXml('   ')).toMatchObject({ ok: false, code: 'empty' });
    expect(parseXml('<a>\u0001</a>')).toMatchObject({ ok: false, code: 'invalid-character' });
    expect(parseXml('<a>&#0;</a>')).toMatchObject({ ok: false, code: 'invalid-reference' });
  });

  it('limits nesting', () => {
    const deep = `${'<a>'.repeat(20)}${'</a>'.repeat(20)}`;
    expect(parseXml(deep, { maxDepth: 10 })).toMatchObject({ ok: false, code: 'depth' });
    expect(parseXml(deep, { maxDepth: 30 }).ok).toBe(true);
  });
});

describe('jsonToXml', () => {
  it('writes the XPath Functions 3.1 representation', () => {
    const { xml } = toXml('{"a":[1,"x",true,false,null],"b":{}}', 0);
    expect(xml).toBe(
      `<?xml version="1.0" encoding="UTF-8"?>\n<map xmlns="${FN_NAMESPACE}"><array key="a"><number>1</number><string>x</string><boolean>true</boolean><boolean>false</boolean><null/></array><map key="b"/></map>\n`,
    );
  });

  it('indents nested values', () => {
    expect(toXml('[[1]]').xml).toContain('<array xmlns');
    expect(toXml('[[1]]').xml).toContain(
      '\n  <array>\n    <number>1</number>\n  </array>\n</array>',
    );
  });

  it('escapes markup and keeps CR', () => {
    const { xml } = toXml('{"<&\\"\\t>":"a<b&c>d\\r\\n"}', 0);
    expect(xml).toContain('key="&lt;&amp;&quot;&#x9;>"');
    expect(xml).toContain('>a&lt;b&amp;c&gt;d&#xD;\n</string>');
  });

  it('uses the escaped form only for characters XML cannot carry', () => {
    const result = toXml('{"k\\u0001":"\\ud800 \\\\ \\u0007","plain":"a\\\\b"}', 0);
    expect(result.escaped).toBe(2);
    expect(result.xml).toContain(
      '<string escaped="true" escaped-key="true" key="k\\u0001">\\uD800 \\\\ \\u0007</string>',
    );
    expect(result.xml).toContain('<string key="plain">a\\b</string>');
  });

  it('keeps number lexemes and duplicate keys', () => {
    const { xml } = toXml('{"n":123456789012345678901234567890,"n":1.50e+3}', 0);
    expect(xml).toContain('<number key="n">123456789012345678901234567890</number>');
    expect(xml).toContain('<number key="n">1.50e+3</number>');
  });

  it('writes JSON Lines records as array items', () => {
    expect(toXml('{"a":1}\n{"a":2}\n', 0).xml).toContain(
      `<array xmlns="${FN_NAMESPACE}"><map><number key="a">1</number></map>`,
    );
  });
});

describe('xmlToJson (XPath mapping)', () => {
  it('round-trips JSON values', () => {
    const source = '{"a":[1,-2.5e3,"x\\ny",true,false,null,{},[]],"b\\u0000":"\\udc00","c":"\\\\"}';
    expect(roundTrip(source)).toBe(
      '{"a":[1,-2.5e3,"x\\ny",true,false,null,{},[]],"b\\u0000":"\\udc00","c":"\\\\"}',
    );
  });

  it('accepts prefixes, comments, and white space', () => {
    const xml = `<j:map xmlns:j="${FN_NAMESPACE}"><!-- note -->\n  <j:string key="a"> x </j:string>\n</j:map>`;
    const result = toJson(xml);
    expect(result).toMatchObject({ ok: true, json: '{"a":" x "}\n' });
    expect(result.ok && result.losses.comments).toBe(1);
  });

  it('reads xs:double and xs:boolean forms', () => {
    const xml = `<array xmlns="${FN_NAMESPACE}"><number> +1.5 </number><number>.5</number><boolean>1</boolean><boolean> 0 </boolean></array>`;
    expect(toJson(xml)).toMatchObject({ ok: true, json: '[1.5,0.5,true,false]\n' });
  });

  it('indents output', () => {
    const xml = `<map xmlns="${FN_NAMESPACE}"><array key="a"><null/></array><map key="b"/></map>`;
    expect(toJson(xml, { indent: 2 })).toMatchObject({
      ok: true,
      json: '{\n  "a": [\n    null\n  ],\n  "b": {}\n}\n',
    });
  });

  it('reports documents that are not the JSON representation', () => {
    expect(toJson('<root/>')).toMatchObject({ ok: false, code: 'not-json-xml', name: 'root' });
    const ns = `xmlns="${FN_NAMESPACE}"`;
    expect(toJson(`<map ${ns}><string>x</string></map>`)).toMatchObject({ code: 'missing-key' });
    expect(toJson(`<array ${ns}><string key="k">x</string></array>`)).toMatchObject({
      code: 'unexpected-key',
    });
    expect(toJson(`<array ${ns}>text</array>`)).toMatchObject({ code: 'unexpected-text' });
    expect(toJson(`<number ${ns}>NaN</number>`)).toMatchObject({ code: 'invalid-number' });
    expect(toJson(`<boolean ${ns}>yes</boolean>`)).toMatchObject({ code: 'invalid-boolean' });
    expect(toJson(`<string ${ns} escaped="true">\\q</string>`)).toMatchObject({
      code: 'invalid-escape',
    });
    expect(toJson(`<string ${ns} other="1">x</string>`)).toMatchObject({
      code: 'unknown-attribute',
    });
    expect(toJson(`<array ${ns}><item/></array>`)).toMatchObject({ code: 'unknown-element' });
    expect(toJson('<p:map/>')).toMatchObject({ code: 'unbound-prefix' });
    expect(toJson('<a>')).toMatchObject({ ok: false, code: 'unexpected-end' });
  });
});

describe('xmlToJson (JsonML mapping)', () => {
  it('maps elements, attributes, and mixed content in order', () => {
    const xml =
      '<?xml version="1.0"?>\n<!-- c --><p class="x">Hello <b>world</b><![CDATA[!]]><?pi?></p>';
    const result = xmlToJson(xml, { mapping: 'jsonml', indent: 0 });
    expect(result).toMatchObject({
      ok: true,
      json: '["p",{"class":"x"},"Hello ",["b","world"],"!"]\n',
    });
    expect(result.ok && result.losses).toEqual({
      comments: 1,
      processingInstructions: 1,
      doctype: false,
      whitespaceTexts: 0,
    });
  });

  it('drops or keeps white space text', () => {
    const xml = '<a>\n  <b/>\n</a>';
    expect(xmlToJson(xml, { mapping: 'jsonml', indent: 0 })).toMatchObject({
      json: '["a",["b"]]\n',
      losses: { whitespaceTexts: 2 },
    });
    expect(xmlToJson(xml, { mapping: 'jsonml', indent: 0, dropWhitespace: false })).toMatchObject({
      json: '["a","\\n  ",["b"],"\\n"]\n',
    });
  });

  it('produces JSON that parses', () => {
    const result = xmlToJson('<r xmlns:x="urn:x" x:a="1"><x:c>日本語</x:c></r>', {
      mapping: 'jsonml',
      indent: 2,
    });
    if (!result.ok) throw new Error(result.code);
    expect(parseJson(result.json).ok).toBe(true);
    expect(result.json).toContain('"x:a": "1"');
  });
});
