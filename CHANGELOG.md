# Changelog

This changelog separates **development changelog versions** (`DEV-NNNN`, a monotonic 4-digit sequence assigned whenever changes land on `main`) from **product release versions** (`vX.Y.Z`, Semantic Versioning, assigned only at official releases). Pull requests stage entries under `[Pending]` without a `DEV` number; see [`AGENTS.md` §12](./AGENTS.md#12-changelog-policy) and [`docs/adr/0002-changelog-dev-versioning.md`](./docs/adr/0002-changelog-dev-versioning.md).
本ファイルは、開発変更履歴バージョン（`main` に変更が入るたびに採番する単調増加の `DEV-NNNN`）と製品リリースバージョン（正式リリース時のみ付与するセマンティックバージョニング `vX.Y.Z`）を分けて管理します。PR は番号を採番せず `[Pending]` に追記します。詳しくは [`AGENTS.md` §12](./AGENTS.md#12-changelog-policy) と [`docs/adr/0002-changelog-dev-versioning.md`](./docs/adr/0002-changelog-dev-versioning.md) を参照してください。

## [Pending]

(none)

## [DEV-0002] - 2026-12-29

- **Sync:** PR #2, PR #3
- **Tool:** Claude Code
- **Refs:** .github/workflows/ci.yml, .github/workflows/pages.yml, package.json, package-lock.json, packages/app/package.json, THIRD_PARTY_NOTICES.md, packages/app/public/THIRD_PARTY_NOTICES.md

### Changed

- **GitHub Actions (Dependabot, PR #2):** `actions/setup-node` moved to a newer commit of v7 in `ci.yml` and `pages.yml`.
- **npm dependencies (Dependabot, PR #3):** eslint 10.17.0, prettier 3.10.3, typescript-eslint 8.76.0, vite 8.4.4, vitest 5.1.2, and preact 11.3.0 (runtime). Third-party notices regenerated for preact 11.3.0; its MIT license text is unchanged from 11.2.0.

## [DEV-0001] - 2026-12-23

- **Sync:** PR #1
- **Tool:** Claude Code
- **Refs:** package.json, package-lock.json, vite.config.ts, vitest.config.ts, tsconfig.json, eslint.config.mjs, .prettierrc.json, .prettierignore, .gitignore, .github/workflows/ci.yml, .github/workflows/pages.yml, .github/dependabot.yml, packages/core/, packages/app/, locales/en.json, locales/ja.json, scripts/, AGENTS.md, CLAUDE.md, README.md, README.ja.md, THIRD_PARTY_NOTICES.md, docs/IMPLEMENTATION_PLAN.md, docs/adr/0001-technology-stack.md, docs/adr/0002-changelog-dev-versioning.md

### Added

- **M0 scaffold:** npm workspaces with `packages/core` (DOM-free; JSON Pointer helpers per RFC 6901 and `formatMessage` / `resolveLocale` for i18n, with Vitest tests) and `packages/app` (Vite 8 + Preact 11 shell: title bar, language switch, About dialog with version, MIT license, and privacy notice, and a local-only status bar).
- **Strict CSP:** the production CSP from XMLens in `packages/app/index.html` and `PRODUCTION_CSP` in `vite.config.ts`, a dev-server-only CSP with a per-process style nonce, and `scripts/csp-build.test.mjs`, which builds the app and asserts the exact CSP, no inline scripts or styles, and relative asset URLs for sub-path deployment.
- **Quality gates copied from XMLens:** ESLint (with `no-eval`, `no-new-func`, and DOM-free and network-free globals for `packages/core`), Prettier, `tsc` 7, `i18n:check`, `license:check` (with the build-time exceptions reviewed in XMLens), `notices:generate` / `notices:check`, and `changelog:check`, combined in `npm run check`.
- **CI and deployment:** `ci.yml` (check, build, and `npm audit --audit-level=high`) and `pages.yml` (deploys `dist/` from `main` with the official Pages actions, pinned to commit SHAs), plus Dependabot for actions and npm.
- **Documentation:** `AGENTS.md` (Claude Code only; eval ban and no remote `$ref` fetching at the top), `CLAUDE.md`, `docs/IMPLEMENTATION_PLAN.md`, ADR-0001 (technology stack), ADR-0002 (changelog versioning), and `README.md` / `README.ja.md`.
