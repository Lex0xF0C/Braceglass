# AGENTS.md

Instructions for AI coding agents and human contributors working on **Braceglass**, a browser-only, MIT-licensed JSON structure analysis and visualization tool deployed on GitHub Pages.

This repository is developed with **Claude Code only**. Read `docs/IMPLEMENTATION_PLAN.md` first: it is the source of truth for scope, priorities (P0–P3), architecture, and milestones. If this file and the plan disagree, stop and ask.

> ## ⚠️ CRITICAL — two rules that are easy to break
>
> 1. **No code evaluation.** The CSP has no `'unsafe-eval'` and must never get one. Never use `eval`, `new Function`, string `setTimeout`, or any library that compiles code at runtime. This rules out **Ajv** (it builds validators with `new Function`). JSON Schema validation uses an interpreting validator (first candidate: `@cfworker/json-schema`; see ADR-0001).
> 2. **No remote fetching of schemas.** Never fetch a remote `$ref`, `$schema`, or `$id` URL, even when a schema points to one. Resolve references only against files the user has loaded, through a `$id` → file table. A reference that cannot be resolved locally is reported as unresolved, not fetched.

## 1. Project at a glance

- **What:** A static web app (no backend) to open, read, check, query, validate, compare, and visualize JSON. Sister project of XMLens: it shares conventions and tooling, not code. Modules copied from XMLens note their origin in a comment.
- **Languages (human):** English is primary. Japanese is secondary and must stay complete.
- **License:** MIT.
- **Hosting:** GitHub Pages under a sub-path (`https://lex0xf0c.github.io/Braceglass/`). The build uses `base: './'`.
- **Privacy:** All processing is local. No telemetry, no uploads, no runtime network calls except explicit user actions.

## 2. Setup and commands

Requirements: Node.js LTS (>= 22.12.0), npm. Contributors use Windows, macOS, and Linux, so **every script must be cross-platform**. No bash-only scripts, no `rm -rf`, no `sed`; use Node scripts.

```
npm ci                   # install exactly from the lockfile
npm run dev              # Vite dev server (dev-only CSP with a per-process style nonce)
npm run build            # production build (static output in dist/)
npm run preview          # serve the production build locally
npm run lint             # ESLint
npm run format           # Prettier (write); `format:check` for CI
npm run typecheck        # tsc 7 (strict): root project + DOM-free packages/core
npm run test             # Vitest unit tests (includes the CSP build test)
npm run test:e2e         # build, then Playwright + axe end-to-end tests (Chromium, Firefox, WebKit)
npm run i18n:check       # key, placeholder, and non-empty parity of locales/en.json and locales/ja.json
npm run license:check    # fails on disallowed or unverified dependency licenses
npm run notices:generate # regenerates THIRD_PARTY_NOTICES.md and packages/app/public/THIRD_PARTY_NOTICES.md
npm run notices:check    # verifies committed notices match runtime dependencies
npm run changelog:check  # verifies CHANGELOG.md follows §12 / ADR-0002
npm run check            # lint + format:check + typecheck + test + i18n:check + license:check + notices:check + changelog:check
```

The `typescript` package is aliased to `@typescript/typescript6` only because `typescript-eslint` needs the TypeScript 6 API; `@typescript/native` (TypeScript 7) provides `tsc`. E2E tests (Playwright + axe) live in `tests/e2e/` and run in CI with `npm run test:e2e` (builds first). The feature specs run in Chromium, Firefox, and WebKit; the size-tier performance budgets, size tiers, and offline support run in Chromium only.

Before declaring any task done, run `npm run check`. Report what you ran and the result. If you could not run something, say so explicitly. Do not claim success without evidence.

## 3. Repository layout

```
packages/core/     Pure TypeScript. No DOM, no browser globals, no network (ESLint-enforced).
                   Parse with offsets, JSON Pointer, strict checks, stats, shape, diff.
packages/app/      Vite + Preact app: UI, i18n wiring, browser adapters.
  index.html       Holds the canonical production CSP <meta>; must equal PRODUCTION_CSP in vite.config.ts.
  src/main.tsx     Thin entry point only (mounts the app). Do NOT add feature code here.
  public/          Static files copied as is (manifest, icon, THIRD_PARTY_NOTICES.md).
packages/schema/   JSON Schema adapter (@cfworker/json-schema, ADR-0006), local $ref resolution, suite runner.
packages/workers/  Document worker (source text, parse index, tree expansion) and its typed client.
packages/viz/      Layout math for the treemap and the schema reference graph, DOM-free.
profiles/<id>/     (only once redistribution terms are verified) bundled profile schemas with PROVENANCE.md.
                   Profile recognition itself lives in packages/core/src/profiles.ts.
locales/           en.json (source of truth), ja.json.
tests/e2e/         Playwright + axe specs; tests/fixtures/ holds small documents with a README.
scripts/           Cross-platform Node check scripts and their tests.
docs/              Implementation plan, ADRs (docs/adr/).
```

Create a planned package only when it gets real code. Keep `packages/core` (and later `schema`, `viz`) free of DOM and browser globals so they can later power a CLI or editor extension.

## 4. Hard rules (do not violate)

### 4.1 Licensing and legal

1. **Clean-room.** Never copy code, UI layout, screenshots, icons, wording, or documentation from any proprietary product. Implement from public specs (IETF RFCs, JSON Schema, W3C) and your own design. Code copied from XMLens (MIT, same maintainer) is allowed and must say so in a comment.
2. **No trademark use.** Do not use the names or logos of commercial products in identifiers, UI text, or docs, and do not name them as the origin of a feature.
3. **Dependencies must be MIT, BSD-2/3, ISC, Apache-2.0, 0BSD, CC0, or Unlicense.** MPL-2.0 or BlueOak needs a reviewed entry in `scripts/license-exceptions.json`. **Never add** GPL, AGPL, LGPL, SSPL, or source-available packages.
4. **Bundled schemas and standards files** (CSAF, SARIF, CycloneDX, SPDX, ...) require verified redistribution terms and a `PROVENANCE.md` (source URL, version, license, retrieval date). Until verified, users load schemas themselves.
5. Before adding any dependency: check its license, maintenance status, and gzipped size, and state them in the PR. Pin versions through the lockfile. Ask first above 100 KB gzipped.
6. Never invent license information. If you cannot verify a license, say "unverified" and ask.

### 4.2 Privacy and security

1. No telemetry, analytics, tracking, or third-party CDN/fonts at runtime. All assets are self-hosted in the build.
2. No network request without an explicit user action. The CSP in `packages/app/index.html` must stay strict; changing it needs an ADR and must keep `scripts/csp-build.test.mjs` passing.
3. No `eval`, `new Function`, or code-compiling libraries (see the CRITICAL box). No inline scripts or styles: inline `style` attributes are blocked by the CSP, so use classes.
4. **JSON input is untrusted.** Never render string values as HTML (`innerHTML`, `dangerouslySetInnerHTML`). Enforce size tiers, depth limits, and worker timeouts.
5. Never fetch remote `$ref` / `$schema` / `$id` URLs (see the CRITICAL box).
6. Run heavy work (parse of large documents, validation, query, diff) in Web Workers with cancellation and timeouts. Do not block the main thread.
7. GitHub Pages cannot set headers: no COOP/COEP, so no `SharedArrayBuffer`. Pass transferable `ArrayBuffer`s to workers.
8. Never commit secrets, tokens, or personal data. Test fixtures contain no real personal or confidential content.

### 4.3 Internationalization (English primary, Japanese secondary)

1. **No user-visible string literals in components.** Use semantic message keys from `locales/en.json` through `formatMessage`.
2. Every new or changed key goes into **both** `en.json` and `ja.json` in the same change; `npm run i18n:check` must pass. If unsure of the Japanese, give your best attempt and mark the PR `needs-ja-review`; never leave a key missing.
3. Use `{name}` placeholders for interpolation and `Intl` for numbers and dates.
4. Code, comments, commit messages, issues, and ADRs are in English. User-facing docs exist in English and Japanese (`README.md`, `README.ja.md`).

### 4.4 Accessibility

- Target **WCAG 2.2 AA**. Everything works by keyboard, with visible focus, sufficient contrast, and `prefers-reduced-motion` support.
- The tree view follows the ARIA tree pattern. Every chart or diagram has a textual or tabular alternative.
- Add axe checks in E2E tests for every new UI surface (from M1).

### 4.5 UI principles (same as XMLens)

- Desktop-application feel: compact title bar, plain toolbar, bordered panes, bottom status bar.
- No development-status or milestone text and no marketing copy in the product UI.
- Flat, dense styling: `0–2px` radius, `1px` borders, no shadows, gradients, pill badges, or emoji. Accent color only for focus, selection, and errors.
- Show only controls that work; never render placeholder menus for unimplemented features.
- Version, MIT license, and privacy notice live in an accessible `<dialog>` About box, with a short local-only note in the status bar.

## 5. Coding conventions

- **TypeScript strict mode** (`noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`). No `any`; prefer `unknown` plus narrowing.
- **Preserve source text:** the parse model keeps raw number lexemes, duplicate keys, and offsets. Never round-trip through `JSON.parse` where fidelity matters (big integers, duplicate keys).
- **JSON Pointer (RFC 6901) is the canonical node address** across editor, tree, diagnostics, and diff. Use the helpers in `packages/core/src/pointer.ts`.
- Functions in `packages/core` are pure where possible and return discriminated unions for expected failures instead of throwing. Public functions get TSDoc.
- Diagnostics are structured objects (`severity`, `code`, message key, params, range, pointer), never bare strings.
- Preact (with signals when needed) is the UI framework in `packages/app`. Keep pure models in their own modules with tests.
- Comments explain _why_, not _what_. Do not reformat unrelated code; Prettier and ESLint are authoritative.
- Lazy-load large modules (validator, query engine, diff). Check the size impact of every dependency.

## 6. Testing requirements

- **Unit (Vitest):** every function in `core`. Bug fixes include a regression test.
- **Fixtures** (`tests/fixtures/` with a README noting origin and license): duplicate keys, integers beyond 2^53, lone surrogates, BOM, deep nesting, huge arrays, JSONC, JSON Lines, CJK text.
- **Conformance:** JSONPath runs the RFC 9535 compliance test suite; JSON Schema runs the official JSON-Schema-Test-Suite for each supported draft. Publish the results (M2).
- **E2E (Playwright + axe):** from M1, in English and Japanese.
- Never weaken, skip, or delete a failing test to make CI pass. Fix the cause or ask.

## 7. How to work

1. **Plan before code** for anything beyond a small fix: read the plan section, state your approach in a few lines, then implement.
2. **Small, focused changes.** One concern per PR.
3. **Respect priorities.** Do not build P2/P3 items before their milestone unless the maintainer asks.
4. **Write an ADR** (`docs/adr/NNNN-title.md`: context, decision, consequences, alternatives) for a significant library, CSP changes, data format changes, and license-sensitive choices.
5. **Update docs and the changelog with code** (§12).
6. **When uncertain, ask** rather than guess, especially on licensing, scope, security posture, and Japanese terminology.
7. **Do not fabricate** API behavior, package features, standards details, or test results. Verify and cite the source (RFC section, spec URL) when it matters.

## 8. Domain notes

- JSON is RFC 8259. Interoperability issues (duplicate keys, number precision, lone surrogates) follow RFC 7493 (I-JSON); report them as warnings, not parse errors.
- JSONC (comments, trailing commas) and JSON Lines are accepted inputs and are always labelled as such in the UI.
- JSONPath is RFC 9535; JSON Patch is RFC 6902. Do not invent syntax extensions without labelling them.
- JSON Schema drafts in scope: 2020-12, 2019-09, draft-07, draft-04. State unsupported keywords in the UI instead of ignoring them silently.
- **CSAF 2.x is JSON** and belongs here; its XML predecessor CVRF belongs to XMLens.
- XML ↔ JSON conversion (M4) has no single standard. The default is the XML representation of JSON in W3C XPath Functions 3.1 (`fn:json-to-xml` / `fn:xml-to-json`); every other mapping is named in the UI, and lost information is reported.

## 9. Git, CI, and deployment

- `main` is always deployable. Work on `feat/…`, `fix/…`, `docs/…`, `chore/…` branches.
- Commits: Conventional Commits in English, imperative mood, signed off (`-s`).
- PRs include a summary, test evidence, screenshots for UI changes (both languages when text changes), and a dependency/license note when `package.json` changes.
- CI (`.github/workflows/ci.yml`) runs `npm ci`, `npm run check`, `npm run build`, and `npm audit --audit-level=high`. Pages (`.github/workflows/pages.yml`) deploys only from `main` through the official Pages actions. Actions are pinned to commit SHAs; Dependabot updates them.
- Do not force-push `main`, rewrite published history, or change workflow permissions without maintainer approval.

## 10. Definition of done

- [ ] Behavior matches the relevant part of `docs/IMPLEMENTATION_PLAN.md`
- [ ] `npm run check` passes (plus E2E for UI changes once E2E exists)
- [ ] New or changed strings exist in both `en.json` and `ja.json`
- [ ] Accessibility checked (keyboard, focus, labels, axe)
- [ ] No new network calls, no CSP loosening, no `eval`, no disallowed licenses
- [ ] Docs updated (en + ja where user-facing)
- [ ] `CHANGELOG.md` updated per §12 and `npm run changelog:check` passes
- [ ] Risks, limitations, and unverified assumptions stated in the PR description

## 11. Ask before doing any of the following

- Adding a dependency with an unusual license, large size (> 100 KB gzipped), or weak maintenance
- Bundling third-party schemas or standards files
- Loosening the CSP, adding network access, or adding analytics
- Changing the UI framework, build tool, or repository layout
- Removing a feature, test, or translation key
- Renaming the project or changing the license

## 12. Changelog policy

(`ADR-0002`, adopted from XMLens)

1. **Change and record together:** every change to code, documentation, or configuration updates `CHANGELOG.md` in the same task.
2. **Read latest first:** re-read `CHANGELOG.md` from disk before editing it.
3. **Numbering and `[Pending]` promotion:** the next number is `(highest existing DEV number) + 1`, four digits (`DEV-NNNN`). When assigning one, **move** the `[Pending]` items into the new entry and leave `[Pending]` with `(none)`.
4. **One `DEV` entry per session:** further direct commits in the same working session append to that session's entry.
5. **Immutable history:** never rewrite past `DEV-NNNN` entries; record corrections under `### Fixed` in a new entry.
6. **No duplicates:** search existing entries before writing; follow-up work goes under `### Changed`.
7. **Sections:** `Added`, `Changed`, `Fixed`, `Security`, `Removed`, `Deprecated`; omit empty ones. Record only what actually changed. Dates are `YYYY-MM-DD` in Asia/Tokyo; append `(UTC)` if only UTC is known, or `date-unknown`; never guess.
8. **PR workflow:** PRs add entries under `## [Pending]` without a number. Whoever merges into `main` assigns the `DEV-NNNN` number (with `- **Sync:** PR #N` or `direct`).
9. **Releases (`vX.Y.Z`):** only on maintainer instruction, add `## [vX.Y.Z] - YYYY-MM-DD` above the latest included `DEV` entry with `Includes: DEV-xxxx … DEV-yyyy`, and tag the commit.

## 13. Session workflow (Claude Code)

**At session start:**

1. Sync to the latest `main` (`git pull`) and make sure there are no uncommitted leftovers.
2. Run `git log --oneline -10` and read the top of `CHANGELOG.md` (`[Pending]` and the latest `DEV-NNNN`).
3. Run `npm ci` if needed, then `npm run check`. Treat a failure as possible unfinished work, not noise.
4. If a previous session left work half done (failing checks, code without a changelog entry, locale parity broken), repair it first and record the repair in the changelog.

**At session end:** leave the branch passing `npm run check` with the changelog updated. If you must stop mid-task, prefer a small consistent commit and state the unfinished part in the final message.
