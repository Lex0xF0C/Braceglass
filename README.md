# Braceglass

Braceglass is a browser-only, MIT-licensed tool for analyzing and visualizing the structure of JSON documents. Everything runs in your browser: nothing is uploaded and there is no telemetry.

[日本語](./README.ja.md)

## Status

The project foundation (build, strict Content Security Policy, checks, and GitHub Pages deployment) is in place. Features arrive milestone by milestone; see [`docs/IMPLEMENTATION_PLAN.md`](./docs/IMPLEMENTATION_PLAN.md).

## Development

Requires Node.js 22.12 or later.

```
npm ci
npm run dev      # http://localhost:3000
npm run check    # lint, format, types, tests, and policy checks
npm run build    # static site in dist/
```

Contributor and agent rules are in [`AGENTS.md`](./AGENTS.md).

## License

[MIT](./LICENSE). Third-party notices: [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md).
