# Linopress

Turn TypeScript doc comments into **editions**: a public Markdown docs site, and an internal
reference synced into Linear Documents. `@internal` APIs appear only in the internal edition.

> Linopress is an independent open-source project. It is not made by or affiliated with Linear.

```bash
npx linopress-cli plan --all    # what publishing every edition would change
LINEAR_API_KEY=lin_api_… npx linopress-cli push --all
```

Status: milestone 4 (editions): each edition goes to its own target, Linear Documents or Markdown
files for a docs site, and `--all` publishes them together. See [GLOSSARY.md](GLOSSARY.md) for the
vocabulary and [docs/spike-findings.md](docs/spike-findings.md) for the validation findings this build
is based on. For a working setup, see [example/](example).

## Usage

```
linopress plan  [edition | --all] [options]   Show what publishing would change (never writes)
linopress push  [edition | --all] [options]   Publish to the edition's target (--dry-run to only plan)
linopress print [edition | --all] [options]   Print the Markdown each page would get
```

Options: source `--typedoc <typedoc.json>` or `--dir <markdown dir>`; target `--team <id>`,
`--project <id>` or `--out <dir>`; `--flat`, `--title <index title>`, `--manifest <file>`,
`--config <file>`, `--all`, `--dry-run`, `--verbose`. Pushing to Linear reads `LINEAR_API_KEY` from
the environment.

Configure editions once:

```ts
// linopress.config.ts
import { defineConfig } from "linopress-cli/config";

export default defineConfig({
  editions: {
    // Everything, including @internal: synced to Linear Documents.
    internal: {
      typedoc: "typedoc.json",
      title: "API (internal)",
      target: "linear",
      team: "<teamId>", // or project: "<projectId>"; layout: "flat" to skip nesting
    },
    // @internal left out: Markdown files for VitePress or any static site generator.
    public: {
      typedoc: "typedoc.json",
      typedocOptions: { excludeInternal: true },
      title: "API",
      target: "markdown",
      out: "docs/api",
    },
  },
});
```

```bash
linopress plan --all     # or: linopress plan public
linopress push --all
```

The config is checked when loaded: an unknown option, a `team` on a Markdown edition or a missing
`out` is an error, not silently ignored.

**Editions from one TypeDoc file.** `typedocOptions` is applied over the edition's `typedoc` file, so
editions differ only where they say so. `{ excludeInternal: true }` drops `@internal` symbols. For an
audience of your own, tag symbols with a category (`@category Team only`) and leave it out of the public
edition with `typedocOptions: { excludeCategories: ["Team only"] }`. (TypeDoc's `excludeTags` only
removes a tag's text from comments; it doesn't hide the symbol.) A separate TypeDoc file per edition
works too.

**Targets.** Each edition goes to one target, and the target decides how the Markdown is cleaned up:

- `linear`: TypeDoc's `<a id>` anchors are removed and in-page `#` links unlinked (Linear shows the
  former as text, and its heading ids aren't TypeDoc's), relative links point at the Linear docs,
  images are uploaded, and every doc gets a footer linking its source files. Sync state lives in
  `.linopress-manifest.json`.
- `markdown`: pages are written to `out` as they are, anchors and `#fragment` links included, with
  their title as an H1 and a "generated, edit the source" comment on top. Embedded images are copied
  next to them. `push` writes changed files and deletes the files of removed pages. It lists what it
  wrote in `<out>/.linopress.json` and never touches anything else in the folder, so `out` can hold a
  site's config and hand-written pages too. If a page would land on a file it didn't write, `push`
  stops and names it; `--force` replaces it (and from then on treats it as its own). Each Markdown
  edition needs its own `out` folder.

**Command names.** `push` publishes an edition to its target and `print` only prints, as before; we
kept them over `print <edition>` for publishing because a command that writes to Linear shouldn't sound
like it prints to the terminal.

Optional top-level `repository` (`"https://github.com/acme/billing"`, `"github.com/acme/billing"`
or `"acme/billing"`) sets where Linear doc footers link to; it defaults to the git `origin` remote. Set
it when the remote uses an SSH host alias (`git@github-work:acme/billing`). Footers link to the code
only when the commit is on a remote branch, so run `push` from a pushed commit (or CI); otherwise
they name the files and the sha without links.

**Images and files.** A relative image in a doc comment (`![Flow](../media/flow.png)` or
`<img src="../media/flow.png">`) or a link to a file (`[spec](../media/spec.pdf)`) is copied by
TypeDoc to `_media/`. For Linear, `push` uploads it to Linear's storage once and rewrites the
reference; the manifest keeps each file's hash, so only new or changed files are uploaded. For
Markdown, it's copied to `<out>/_media/`. `plan` lists the uploads and warns about files that don't
exist.

## Repository layout

```
packages/
  core/      @linopress/core     sync engine: layout, manifest, hashing, plan/apply, link rewriting
                                 (knows nothing about TypeDoc, Linear or the CLI)
  linear/    @linopress/linear   Linear target over raw GraphQL, and the Markdown clean-up Linear needs
  markdown/  @linopress/markdown Markdown target: renders an edition as files, plans and applies to a folder
  typedoc/   @linopress/typedoc  TypeDoc source: runs TypeDoc, reads Markdown as pages
  cli/       linopress-cli       the published package: bin `linopress` + subpath exports
example/                         Acme Billing: example usage (linopress.config.ts) and test fixture
scripts/                         dev tools: linear:whoami (teams/projects), linear:introspect (live schema)
docs/spike-findings.md           milestone 1 validation findings
```

Dependencies point one way: `cli → linear, markdown, typedoc → core`.

**One published package.** Only `linopress-cli` is published. The `@linopress/*` packages are
private workspace packages that tsdown bundles into it, and they surface as subpath exports:
`linopress-cli` (engine), `linopress-cli/config`, `linopress-cli/linear`, `linopress-cli/markdown`,
`linopress-cli/typedoc`.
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

## License

[MIT](LICENSE)
