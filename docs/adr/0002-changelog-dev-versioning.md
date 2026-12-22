# ADR-0002: Development Changelog Versioning (`DEV-NNNN`)

- **Status:** Accepted (adopted from XMLens ADR-0013)
- **Date:** 2026-12-22

## Context

Changes reach `main` far more often than product releases happen. A single Keep a Changelog `[Unreleased]` section would grow without boundaries, and mapping every merge to a Semantic Version would inflate version numbers. XMLens solved this with a separate development sequence, and Braceglass keeps the same scheme so that both projects read alike.

## Decision

1. **Product versions (`vX.Y.Z`)** follow Semantic Versioning and are created only on explicit maintainer-directed releases, with a git tag.
2. **Development changelog versions (`DEV-NNNN`)** are a four-digit, monotonically increasing sequence assigned whenever changes land on `main`. Braceglass starts its own sequence at `DEV-0001`; numbers are not shared with XMLens.
3. **`CHANGELOG.md`** has, newest first: a short bilingual introduction, `## [Pending]` for changes in open pull requests (`(none)` when empty), and `## [DEV-NNNN] - YYYY-MM-DD` entries with `- **Sync:**` and `- **Refs:**` metadata and `Added` / `Changed` / `Fixed` / `Security` / `Removed` / `Deprecated` subsections.
4. Pull requests stage entries under `[Pending]`; whoever merges assigns the next number and moves the entries.
5. Past entries are immutable; corrections go under `### Fixed` in a later entry.

The rules are enforced by `scripts/check-changelog.mjs` (copied from XMLens) through `npm run changelog:check`.

## Consequences

- Every change on `main` has a dated, searchable checkpoint without touching product versions.
- Contributors must re-read `CHANGELOG.md` before numbering to avoid collisions.

## Alternatives considered

- **Keep a Changelog `[Unreleased]` only:** rejected for the unbounded growth described above.
- **Date-based numbers (`YYYY.MM.DD-NN`):** rejected because they look like CalVer releases.
