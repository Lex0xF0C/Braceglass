# ADR-0003: Own Source-Preserving JSON Parser with a Typed-Array Index

- **Status:** Accepted
- **Date:** 2026-12-29

## Context

M1 needs parsing with offsets for the editor, the tree, the breadcrumb, and diagnostics. The plan and ADR-0001 proposed `jsonc-parser` (MIT) with a visitor that detects duplicate keys and big integers, and `@humanwhocodes/momoa` (Apache-2.0) as the fallback.

Requirements that shape the choice:

- **Fidelity** (AGENTS.md §5): raw number lexemes, duplicate keys, and offsets must survive. Strings must be checked for lone surrogates and noncharacters (RFC 7493 §2.1), numbers for range and precision (RFC 7493 §2.2).
- **Large documents** (plan: size tiers): the model lives in a worker and must stay small. A tree of JavaScript objects costs several times the size of a compact index and puts pressure on the garbage collector.
- **Inputs**: JSON, JSONC (comments, trailing commas), and JSON Lines, each labelled in the UI.
- **Deep nesting** must not overflow the call stack.

## Decision

Braceglass parses with its own scanner in `packages/core/src/parse.ts`:

- An iterative state machine (no recursion), with a configurable depth limit (`limit.depth`, default 10,000).
- The result is a `JsonIndex` of typed arrays: kind, value range, key range, parent, and a contiguous child list per container. Node ids are in document order, which makes parent-before-child passes, binary search of children, and offset lookups cheap.
- Strings and numbers are not materialized; their text is sliced from the source when needed. Keys are decoded during parsing only to detect duplicates.
- Syntax errors stop parsing and return the first error. Interoperability findings are warnings and never stop parsing. Comments and trailing commas are accepted and make the document JSONC. Several top-level values separated by line breaks make it JSON Lines, wrapped in a synthetic array so that pointers (`/3/name`) work the same way.
- Every diagnostic is a structured object with a stable code and a `diagnostic.<code>` message key; `analyzeJson` adds the JSON Pointer of the closest node.

Measured on a synthetic array of user records with Node.js 22 (one run, development machine, 2026-12-29): 15.6 MB / 1.3 million nodes parsed in about 0.23 s with an index of about 75 MB; 64 MB / 5.2 million nodes in about 0.95 s and 270 MB. `JSON.parse` on the same text took about half the time but keeps no offsets. Browser measurements that set the size tiers are recorded with the M1 UI work.

## Consequences

- No new runtime dependency for parsing, so there is no license or size review and nothing to keep in sync with an upstream API.
- The parser and its checks must be tested here: unit tests cover syntax errors, every warning code, JSONC, JSON Lines, deep nesting, and offsets. A wider conformance corpus can be added later.
- Errors are not recovered from: a document with a syntax error has no tree until it is fixed. The editor still shows the error location.
- `JsonIndex` is a plain object of typed arrays, so it can later be transferred between workers if needed.

## Alternatives considered

- **`jsonc-parser`:** tolerant and well tested, but its tree (`parseTree`) builds one object per value, and a visitor-based index would still need our own bookkeeping for keys, numbers, and surrogates. It could not be inspected from the development environment (the npm registry was unreachable), so its published size was also unverified.
- **`@humanwhocodes/momoa`:** a full AST with positions; same memory concern, and its JSONC and JSON Lines handling would need checks of its own.
- **`JSON.parse` plus a separate scan:** fast, but loses duplicate keys and big-integer lexemes, which are exactly what the strict checks report.
