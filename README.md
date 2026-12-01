# Linopress

Turn TypeScript doc comments into **editions**: a public Markdown docs site, and an internal
reference synced into Linear Documents. `@internal` APIs appear only in the internal edition.

> Linopress is an independent open-source project. It is not made by or affiliated with Linear.

```bash
npx linopress-cli plan --typedoc typedoc.internal.json --team <teamId>   # what would change
LINEAR_API_KEY=lin_api_… npx linopress-cli push --typedoc typedoc.internal.json --team <teamId>
```

Status: milestone 3 (links and assets): images in doc comments are uploaded to Linear, and every
doc's footer links to its source files on GitHub. See [GLOSSARY.md](GLOSSARY.md) for the vocabulary and
[docs/spike-findings.md](docs/spike-findings.md) for the validation findings this build is based on.
For a working setup, see [example/](example).

## Usage

```
linopress plan  [edition] [options]   Show what a sync would change (never writes)
linopress push  [edition] [options]   Sync to Linear (--dry-run to only plan)
linopress print [edition] [options]   Print the Markdown each doc would get
```

Options: `--typedoc <typedoc.json>` or `--dir <markdown dir>`, `--team <id>` or `--project <id>`,
`--flat`, `--title <index title>`, `--manifest <file>`, `--config <file>`, `--dry-run`, `--verbose`.
`push` reads `LINEAR_API_KEY` from the environment.

Or configure editions once:

```ts
// linopress.config.ts
import { defineConfig } from "linopress-cli/config";

export default defineConfig({
  editions: {
    internal: {
      typedoc: "typedoc.internal.json",
      title: "API (internal)",
      linear: { team: "<teamId>" },
    },
  },
});
```

```bash
linopress plan internal
```

Optional top-level `repository` (`"https://github.com/acme/billing"`, `"github.com/acme/billing"`
or `"acme/billing"`) sets where doc footers link to; it defaults to the git `origin` remote. Set it
when the remote uses an SSH host alias (`git@github-work:acme/billing`). Footers link to the code
only when the commit is on a remote branch, so run `push` from a pushed commit (or CI); otherwise
they name the files and the sha without links.

**Images and files.** A relative image in a doc comment (`![Flow](../media/flow.png)` or
`<img src="../media/flow.png">`) or a link to a file (`[spec](../media/spec.pdf)`) is copied by
TypeDoc to `_media/`. `push` uploads it to Linear's storage once and rewrites the reference; the
manifest keeps each file's hash, so only new or changed files are uploaded. `plan` lists the
uploads and warns about files that don't exist.

## Repository layout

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
pnpm --filter linopress-example plan   # run the built CLI on example/
```

Tooling choices:

- **TypeScript 6.0**, strict, ESM only, project references. TypeDoc 0.28 supports TS up to 6.0, so not 7.
- **Typecheck with `tsc -b`, build with tsdown.** Internal packages export their `.ts` source, so tests
  and the CLI bundle need no build step for them. Only the published package is built. tsdown bundles
  the workspace code and rolls up `.d.ts`, which plain `tsc` can't do across packages.
- **Vitest** with one root config. **Biome** for lint and format.
