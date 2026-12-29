# ADR-0004: Reader Architecture — Document Worker, Worker-Side Tree, Editor, Size Tiers, Offline

- **Status:** Accepted
- **Date:** 2026-12-29

## Context

M1 ("open and read", P0) needs an editor, a tree view, a breadcrumb, statistics, and diagnostics that all share one address (the JSON Pointer), and it must stay responsive for large documents: heavy work runs in workers (AGENTS.md §4.2), and the UI holds only summaries and pointers (plan: Architecture). The parser and its index are covered by ADR-0003.

## Decision

1. **One document worker** (`packages/workers`, `documentWorker.ts`) owns the source text, the parse index, and the tree's expansion state. The app talks to it through `DocumentClient`, a typed request/response layer with a timeout per request and cancellation: a timeout, or a new `open` while one is running, terminates the worker, and the next request starts a fresh one. File bytes are transferred as `ArrayBuffer`s (no `SharedArrayBuffer`, since Pages cannot send COOP/COEP).
2. **The tree is computed in the worker.** The worker keeps the set of expanded nodes and, for each expanded container, prefix sums of its children's visible row counts. The app asks for a window of rows (`window(start, count)`), so the tree is virtualized end to end: an array with a million items costs one prefix array, not a million DOM nodes or messages. Expansion survives edits by pointer.
3. **Tree view** follows the WAI-ARIA tree pattern (`aria-level`, `aria-posinset`, `aria-setsize`, `aria-expanded`, roving `tabindex`; arrows, Home/End, Page Up/Down, Enter). Row heights are fixed and spacers are sized through the CSSOM, which the CSP allows.
4. **Editor:** CodeMirror 6 in an open ShadowRoot with constructable stylesheets, as in XMLens (XMLens ADR-0005). Highlighting uses a small stream tokenizer (`StreamLanguage` from `@codemirror/language`) instead of `@codemirror/lang-json`: Braceglass already parses in the worker, so the editor needs token colors only, and the stream tokenizer also colors JSONC comments. All CodeMirror packages are the versions XMLens already ships (MIT); `@lezer/json` and `@codemirror/lang-json` would have been new, unreviewed dependencies. `Tab` is not bound to indentation, so keyboard focus can leave the editor (WCAG 2.1.2).
5. **Size tiers** (`packages/app/src/document.ts`), measured in `docs/performance.md`:

   | Tier        | Size (UTF-16 code units, about bytes) | Behavior                                                                          |
   | ----------- | ------------------------------------- | --------------------------------------------------------------------------------- |
   | `full`      | up to 8 MiB                           | Editable editor with highlighting, live re-parsing, inline diagnostics, rewriting |
   | `large`     | up to 48 MiB                          | Read-only editor without highlighting; the tree leads                             |
   | `huge`      | up to 128 MiB                         | No editor; tree, breadcrumb, problems, and statistics                             |
   | `too-large` | above 128 MiB                         | Not opened; the user is told the limit                                            |

   The tier is chosen from the file size before reading, so a refused file is never loaded.

6. **Offline:** a service worker generated at build time, copied from XMLens (XMLens ADR-0021): it precaches every build output (including the document worker chunk), serves same-origin GET requests cache first, falls back to the cached shell for navigations, and drops old `braceglass-` caches. It is registered in production builds only.
7. **E2E tests:** Playwright with axe-core (both dev-only; axe-core is MPL-2.0 and was approved by the maintainer on 2026-12-29 as a reviewed exception, as in XMLens). Chromium only in M1; Firefox and WebKit are added with the M3 accessibility pass.

## Consequences

- The main thread never holds an index or a full tree; for the `huge` tier it does not even hold the text.
- Every interaction that needs the document (expanding, caret sync, breadcrumb, format) is an asynchronous round trip to the worker. Round trips are small (a window of rows or one location).
- A syntax error leaves no tree (ADR-0003); the editor and the problems list still work.
- Rewriting (format, minify, sort keys) is offered only in the `full` tier, where the result goes back into the editor.

## Alternatives considered

- **Tree state in the main thread** with child lists fetched on expansion: simpler, but scrolling through a large expanded array would need the whole child list in the main thread.
- **`@codemirror/lang-json`:** a full Lezer grammar, more than highlighting needs, and two new packages to review.
- **One limit instead of tiers:** either small files lose the editor or large files freeze the tab.
