# Linopress

Turn TypeScript doc comments into **editions**: a public Markdown docs site, and an internal
reference synced into Linear Documents. `@internal` APIs appear only in the internal edition.

> Linopress is an independent open-source project. It is not made by or affiliated with Linear.

```bash
npx linopress-cli plan --all    # what publishing every edition would change
LINEAR_API_KEY=lin_api_… npx linopress-cli push --all
```

## Demo

Linopress documents itself. Its public edition is the site at
[linopress.karolnov.dev](https://linopress.karolnov.dev); its internal edition is synced into Linear on
every push to `main`. In the video, a Linear issue `@`-mentions an internal-only doc, and Linear's
agent answers a question about the issue from that doc:

https://github.com/user-attachments/assets/4ab8460c-6907-4c5d-ac87-faefdf0ecd52

For a working setup, see [example/](example) or this repo itself ([Linopress on itself](#linopress-on-itself)).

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

**Broken doc comments.** Linopress validates like TypeDoc's own CLI. With `treatWarningsAsErrors` (or
`treatValidationWarningsAsErrors`) in the TypeDoc options, a dangling `{@link}` or another TypeDoc
warning fails `plan`, `push` and `print`, so `plan` in CI catches it.

**Targets.** Each edition goes to one target, and the target decides how the Markdown is cleaned up:

- `linear`: TypeDoc's `<a id>` anchors are removed and in-page `#` links unlinked (Linear shows the
  former as text, and its heading ids aren't TypeDoc's), relative links point at the Linear docs,
  images are uploaded, and every doc gets a footer linking its source files. Sync state lives in
  `.linopress-manifest.json`. Linear's version history records only edits made in Linear, not
  updates through its API, so synced docs show no history there: the git history of the doc
  comments is the record of what changed.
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

## GitHub Action

The action in this repository runs `plan` on pull requests and `push` on pushes to the default
branch, and writes the CLI's output to the job summary:

```yaml
# .github/workflows/docs.yml
name: Docs
on:
  push:
    branches: [main]
  pull_request:

permissions:
  contents: write # push saves the manifest to a branch
  pull-requests: write # and opens a pull request to merge it

concurrency:
  group: linopress-${{ github.ref }} # one push at a time, so manifest saves don't race

jobs:
  docs:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
      - run: npm ci # linopress-cli, TypeDoc and your project's dependencies
      - uses: KarolNov/linopress@v0
        with:
          linear-api-key: ${{ secrets.LINEAR_API_KEY }}
      # On push, the Markdown editions are now in their `out` folders: build and deploy the site here.
```

| Input               | Default                                  | Meaning                                                                        |
| ------------------- | ---------------------------------------- | ------------------------------------------------------------------------------ |
| `command`           | `auto`                                   | `plan`, `push`, or `auto`: `push` on a push to the default branch, else `plan` |
| `edition`           | every edition (`--all`)                  | One edition from the config                                                    |
| `team`, `project`   |                                          | Linear team or project id, overriding the config (needs `edition`)             |
| `args`              |                                          | Extra CLI arguments, e.g. `--verbose`                                          |
| `working-directory` | `.`                                      | Folder with `linopress.config`                                                 |
| `linear-api-key`    | `LINEAR_API_KEY` from the environment    | Needed to push to Linear                                                       |
| `comment`           | `false`                                  | On pull requests, also post the plan as a comment (edited on later pushes)     |
| `save-manifest`     | `true`                                   | After `push`, save a changed manifest to a branch and open a pull request      |
| `github-token`      | `github.token`                           | Token for the manifest branch and pull request                                 |
| `manifest`          | `:(top,glob)**/.linopress-manifest.json` | Git pathspec of the manifests to save                                          |

With `comment: true`, pull requests also get the plan as a comment, edited in place on later pushes
(it needs `pull-requests: write`; pull requests from forks get only the job summary).

Outputs: `command` (`plan` or `push`), `manifest-branch` and `manifest-pr` (when the manifest
changed).

The action runs the `linopress` the project installs (it looks in `node_modules/.bin` from
`working-directory` up to the repository root), because the config imports `linopress-cli/config` and
TypeDoc needs the project's dependencies. Install them in a step before it.

**The manifest in CI.** `push` records which Linear doc each page became in
`.linopress-manifest.json`, and the next push needs that record to update those docs rather than
create new ones. The action doesn't commit to your default branch, since it's often protected.
After a `push` that changed the manifest, it commits only the manifest to
`linopress/manifest-<branch>` (one commit on top of what was published, force-pushed each time) and
opens a pull request from it, or updates the open one. Merge it whenever convenient: until then,
every run, `plan` on pull requests included, reads the manifest from that branch, so pushes in
between update the same docs. Once its pull request is merged, runs ignore the branch, and deleting it is fine.

- The manifest is saved even when the push failed part-way, since the docs created so far are in it.
- If the manifest changed but can't be saved (it's gitignored, the push ran on a tag, or the branch
  can't be pushed), the job fails rather than lose it.
- If only the pull request can't be opened, the job warns and links to open it by hand: the manifest
  is already safe on the branch. To let the action open it, allow GitHub Actions to create pull
  requests (Settings → Actions → General).
- A pull request opened with the default `GITHUB_TOKEN` doesn't trigger workflows. If your default
  branch requires checks, pass a PAT or GitHub App token as `github-token`.

Markdown output isn't committed: it stays in the working tree for later steps, such as building the
site.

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
site/                            VitePress site for Linopress's own public edition (Cloudflare)
linopress.config.ts              Linopress's own editions: typedoc.internal.json, typedoc.public.json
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

## Linopress on itself

Linopress publishes its own docs, using the released `linopress-cli` from npm:

- The public edition (`typedoc.public.json`) covers what `linopress-cli` exports. It's built into
  the site at [linopress.karolnov.dev](https://linopress.karolnov.dev) from `site/`.
- The internal edition (`typedoc.internal.json`) covers every module in `packages/` and goes to
  Linear, in the team set by the `LINOPRESS_TEAM` repository variable.

[`.github/workflows/docs.yml`](.github/workflows/docs.yml) runs the action: a plan on pull
requests, and on `main` a push to Linear plus a deploy of the site to Cloudflare. To work on the site
locally, run `pnpm docs:api` and then `pnpm docs:dev`.

## Development

Node ≥ 22.18, pnpm 10 (pinned in `packageManager`). [GLOSSARY.md](GLOSSARY.md) defines the words the
code and docs use (edition, target, manifest, …).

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
