# ADR-0008: XML ↔ JSON Conversion with the XPath Functions 3.1 Representation and JsonML

- **Status:** Accepted
- **Date:** 2026-12-30

## Context

M4 adds XML ↔ JSON conversion (plan: "XML ↔ JSON conversion", P2). There is no single standard mapping. The plan sets the default: the XML representation of JSON in W3C XPath and XQuery Functions and Operators 3.1, §17.5 (`fn:json-to-xml` / `fn:xml-to-json`), which is lossless for JSON values. Every other mapping must be named in the UI, and lost information must be reported (AGENTS.md §8).

Constraints:

- The conversion runs in the document worker, where `DOMParser` does not exist, and `packages/core` must stay DOM-free (AGENTS.md §3).
- XML input is untrusted. Entity expansion and external entities must not be possible, and no network request may happen (AGENTS.md §4.2).
- Number lexemes and duplicate keys must survive (AGENTS.md §5).
- The npm registry is not reachable from the development environment, so XML parser packages could not be inspected or measured here.

## Decision

- **Own XML parser** (`packages/core/src/xml.ts`): non-validating XML 1.0 with offsets for error messages. It decodes the five predefined entities and character references, normalizes line ends and attribute white space (XML 1.0 §2.11, §3.3.3), checks characters against the `Char` production, and limits nesting to 1,000 elements. A document type declaration with an internal subset is refused; references to any other entity are errors. Namespaces are resolved by the conversion, not the parser.
- **JSON → XML** (`jsonToXml`): the XPath Functions 3.1 representation with the default namespace `http://www.w3.org/2005/xpath-functions`, written iteratively so that any depth the JSON parser accepts works. Three labelled differences from `fn:json-to-xml` keep the conversion lossless: numbers keep their lexemes, duplicate keys are kept, and a string or key is written in the escaped form (`escaped="true"`, `escaped-key="true"`) only when it holds a character that XML cannot carry (control characters, lone surrogates). CR is written as `&#xD;` so that it survives XML line-end normalization. JSON Lines records become the items of one `array`; comments are dropped. Both are reported.
- **XML → JSON, XPath mapping** (`xmlToJson`, mapping `xpath`): follows `fn:xml-to-json` (elements in the namespace, `key`, `escaped`, `escaped-key`, `xs:boolean` and `xs:double` forms; attributes in other namespaces, comments, and processing instructions are ignored). Differences: a number that is already a valid JSON number is copied as written instead of going through `xs:double`, and duplicate keys are kept (the JSON view then warns about them). Anything else is refused with a located message that suggests JsonML.
- **XML → JSON, JsonML mapping** (mapping `jsonml`): the array form of JsonML for any XML: `["name", {attributes}, ...children]`, keeping element order and mixed content. Comments, processing instructions, the document type declaration, and (optionally, by default) white-space-only text are left out and counted.
- **Encodings:** the worker decodes XML bytes with the encoding named by the byte order mark or the XML declaration through `TextDecoder`, so Shift_JIS, EUC-JP, and other WHATWG encodings work; UTF-8 otherwise.
- **Limits:** XML input and documents converted to XML are limited to 32 MiB.

## Consequences

- No new dependency. Round trips JSON → XML → JSON keep values, lexemes, and duplicate keys (unit tests, including escaped strings and keys).
- The UI has a Convert tab with both directions; `.xml` files opened or dropped on the window are converted with the chosen mapping.
- DTD validation, external entities, and XML 1.1 are not supported. Namespace prefixes are kept as written in JsonML names.

## Alternatives considered

- **`DOMParser` on the main thread:** available in browsers but not in workers, and it keeps the whole DOM on the main thread for large files. It also hides offsets.
- **An XML parser package (for example `saxes`, ISC):** could not be inspected or measured here; the needed subset is small.
- **BadgerFish or Parker conventions:** they lose element order or mixed content, or depend on the data. JsonML keeps order and is described at jsonml.org.
