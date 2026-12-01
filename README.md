# Linopress

Turn TypeScript doc comments into **editions**: a public Markdown docs site, and an internal
reference synced into Linear Documents. `@internal` APIs appear only in the internal edition.

> Linopress is an independent open-source project. It is not made by or affiliated with Linear.

Status: milestone 2 (core sync), landing as a stack of PRs. See [GLOSSARY.md](GLOSSARY.md) for the vocabulary and
[docs/spike-findings.md](docs/spike-findings.md) for the validation findings this build is based on.

## Repository layout (target)

```
packages/
  core/      @linopress/core     sync engine: layout, manifest, hashing, plan/apply, link rewriting
                                 (knows nothing about TypeDoc, Linear or the CLI)
  linear/    @linopress/linear   Linear target over raw GraphQL
  typedoc/   @linopress/typedoc  TypeDoc source: runs TypeDoc, reads Markdown as pages
  cli/       linopress-cli       the published package: bin `linopress` + subpath exports
example/                         Acme Billing: example usage (linopress.config.ts) and test fixture
scripts/                         dev tools: linear:whoami (teams/projects), linear:introspect (live schema)
docs/spike-findings.md           milestone 1 validation findings
```

Dependencies point one way: `cli → linear, typedoc → core`.

**One published package.** Only `linopress-cli` is published. The `@linopress/*` packages are
private workspace packages that tsdown bundles into it, and they surface as subpath exports:
`linopress-cli` (engine), `linopress-cli/config`, `linopress-cli/linear`, `linopress-cli/typedoc`.
The split gives enforced boundaries and per-package tests and typecheck at dev time, while users
install one unscoped package with no version matrix. If a package becomes useful on its own,
publishing it later is a `package.json` change.

TypeDoc and typedoc-plugin-markdown are optional peer dependencies, loaded only when an edition
uses `--typedoc`.

## Development

Node ≥ 22.18, pnpm 10 (pinned in `packageManager`).

```bash
pnpm install
pnpm build       # tsdown → packages/cli/dist
pnpm test        # vitest, all packages
pnpm lint        # biome (format + lint)
pnpm typecheck   # tsc -b over project references
```

Tooling choices:

- **TypeScript 6.0**, strict, ESM only, project references. TypeDoc 0.28 supports TS up to 6.0, so not 7.
- **Typecheck with `tsc -b`, build with tsdown.** Internal packages export their `.ts` source, so tests
  and the CLI bundle need no build step for them. Only the published package is built. tsdown bundles
  the workspace code and rolls up `.d.ts`, which plain `tsc` can't do across packages.
- **Vitest** with one root config. **Biome** for lint and format.
