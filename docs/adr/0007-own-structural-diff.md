# ADR-0007: Own Structural Diff and JSON Patch over the Parse Index

- **Status:** Accepted
- **Date:** 2026-12-29

## Context

M3 adds a structural diff (plan: "Structural diff", P1): compare two documents by JSON Pointer, match array items by a key, and export a JSON Patch (RFC 6902). The plan listed `jsondiffpatch` (MIT) as optional and asked for a pointer-based diff first.

Constraints:

- Changes must point into both documents with JSON Pointers and source locations (AGENTS.md §5), so that a click can reveal the value in the editor and the tree.
- Values must not be round-tripped through `JSON.parse` where fidelity matters (AGENTS.md §5): `12345678901234567890` and `12345678901234567891` are different numbers, and a patch must carry the right document's number lexemes unchanged.
- The npm registry is not reachable from the development environment, so `jsondiffpatch` could not be inspected or measured here. It works on JavaScript values and produces its own delta format, which would need a converter to RFC 6902.

## Decision

`packages/core/src/diff.ts` compares two `JsonIndex` trees (ADR-0003) iteratively:

- Objects member by member. With duplicate names the last member counts, as in `resolvePointer`.
- Arrays by position by default. When the user names a member (for example `id`), an array whose items on both sides are all objects with a unique scalar value for that member is matched by that value; other arrays fall back to positions, and the fallbacks are counted for the UI.
- Scalars by value: strings after decoding escapes, numbers by their exact decimal value (`canonicalNumber`), so `1.0` equals `1` and large integers are compared exactly. A change of type is a replacement.
- The changes come out in the order of a JSON Patch that turns the left document into the right one: removals from the end, then additions and moves (keyed arrays), then the members of matched values. Every change is one `add`, `remove`, `replace`, or `move` operation; `formatJsonPatch` copies values from the right document's source.
- Budgets: at most 200,000 changes and 50 million steps. Above them the comparison stops with a message instead of hanging the worker.

## Consequences

- No new dependency. The unit tests apply every generated patch to the left document and compare it with the right one, including 600 random document pairs.
- Positional comparison of an array with one item inserted near the start reports every later item as changed; the UI suggests matching by a member name. A longest-common-subsequence match for arrays without keys is not implemented.
- Measured with Node.js 22 on 200,000 records (11.2 MB) with 50 removals, one addition, and about 2,000 changed values (development machine, 2026-12-29): keyed comparison 1.7 s, patch text 3 ms. The positional comparison of the same pair exceeds the change budget, as expected.
- For JSON Lines, both documents are compared as arrays of records; the patch addresses records by index.

## Alternatives considered

- **jsondiffpatch:** works on JavaScript values (no offsets, lossy numbers), its own delta format, and could not be measured here.
- **Comparing `toJsValue` results:** simpler, but loses large-integer precision and duplicate-key visibility.
