# linopress-cli

Turn TypeScript doc comments into **editions**: an internal API reference synced into Linear
Documents, and a public reference written as Markdown for your docs site. `@internal` APIs appear
only in the internal edition.

> Linopress is an independent open-source project. It is not made by or affiliated with Linear.

- **Nested docs.** Each module becomes a Linear document nested under an index document, in a team
  or a project. `--flat` keeps them side by side with title prefixes instead.
- **Only what changed.** A manifest remembers which page maps to which document and a hash of what
  was sent, so a push updates only the pages whose content changed.
- **Working links.** Links between pages point at the Linear documents, images in doc comments are
  uploaded, and every document gets a footer linking its source files.
- **Plan first.** `plan` shows what a push would change, without writing anything.

## Install

Node 22.18 or later. TypeDoc and its Markdown plugin are peer dependencies, needed when an edition
reads a `typedoc.json`:

```bash
npm install --save-dev linopress-cli typedoc typedoc-plugin-markdown
```

## Quick start

1. Add a `typedoc.json` for your entry points (see TypeDoc's
   [options](https://typedoc.org/documents/Options.html)), with
   `"plugin": ["typedoc-plugin-markdown"]`.
2. Describe your editions in `linopress.config.ts` (name it `linopress.config.mts` if your
   `package.json` doesn't set `"type": "module"`):

   ```ts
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

3. Check what would change, then publish. Pushing to Linear reads a personal API key from
   `LINEAR_API_KEY` (create one in Linear under Settings → Account → Security & access):

   ```bash
   npx linopress plan --all
   LINEAR_API_KEY=lin_api_… npx linopress push --all
   ```

4. Commit `.linopress-manifest.json`. The next push uses it to find the documents it created
   instead of making new ones.

## Commands

```
linopress plan  [edition | --all] [options]   Show what publishing would change (never writes)
linopress push  [edition | --all] [options]   Publish to the edition's target (--dry-run to only plan)
linopress print [edition | --all] [options]   Print the Markdown each page would get
```

| Option                          | Meaning                                                                 |
| ------------------------------- | ----------------------------------------------------------------------- |
| `--typedoc <file>`              | TypeDoc options file to run                                             |
| `--dir <dir>`                   | Folder of already-generated Markdown                                    |
| `--team <id>`, `--project <id>` | Linear team or project to hold the docs                                 |
| `--out <dir>`                   | Write Markdown files to this folder instead of Linear                   |
| `--force`                       | `push`: replace files in the output folder that Linopress didn't write  |
| `--flat`                        | Top-level docs with title prefixes instead of nesting under the index   |
| `--title <title>`               | Index page title, or the prefix with `--flat` (default "API Reference") |
| `--manifest <file>`             | Sync state file (default `.linopress-manifest.json`)                    |
| `--config <file>`               | Config file (default `linopress.config.{ts,mts,js,mjs}`)                |
| `--all`                         | Run for every edition in the config                                     |
| `--dry-run`                     | `push`: plan only, change nothing                                       |
| `--verbose`                     | `plan`: also list unchanged docs and files                              |

Flags override the edition's config. Without a config file, pass a source and a target directly:
`linopress push --typedoc typedoc.json --team <teamId>`.

## Editions

An edition is one view of your API for one audience, published to one target. Editions can share a
`typedoc.json`: `typedocOptions` is applied over it, so they differ only where they say so.

- `{ excludeInternal: true }` drops `@internal` symbols.
- For an audience of your own, tag symbols with a category (`@category Team only`) and leave it out
  with `typedocOptions: { excludeCategories: ["Team only"] }`. TypeDoc's `excludeTags` only removes
  a tag's text from comments; it doesn't hide the symbol.
- `{ treatWarningsAsErrors: true }` (or `treatValidationWarningsAsErrors`) makes TypeDoc warnings,
  such as a dangling `{@link}`, fail `plan`, `push` and `print`, so CI catches broken doc comments.

The config is checked when loaded: an unknown option, a `team` on a Markdown edition or a missing
`out` is an error.

## Targets

**`linear`**: Linear Documents in a team or project.

- TypeDoc's `<a id>` anchors are removed and in-page `#` links are unlinked: Linear would show the
  anchors as text, and its heading ids differ from TypeDoc's.
- Relative links point at the Linear documents. Images and linked files (`![Flow](../media/flow.png)`)
  are uploaded once, and again only when they change.
- The footer links each source file at the pushed commit, using the git `origin` remote. Set a
  top-level `repository` (`"acme/billing"` or a full URL) if the remote uses an SSH host alias. Links
  appear only when the commit is on a remote branch, so push from a pushed commit or from CI.
- Linear's version history records only edits made in Linear, not updates through its API, so
  synced docs show no history there. The git history of the doc comments is the record.

**`markdown`**: files in `out`, ready for VitePress or another static site generator.

- Pages keep TypeDoc's anchors and `#fragment` links, get their title as an H1, and start with a
  "generated, edit the source" comment. Images are copied to `<out>/_media/`.
- `push` writes changed files and deletes the files of removed pages. It records what it wrote in
  `<out>/.linopress.json` and never touches anything else, so `out` can also hold your site's config
  and hand-written pages. If a page would overwrite a file it didn't write, `push` stops and names it;
  `--force` replaces it. Each Markdown edition needs its own `out`.

## GitHub Action

`KarolNov/linopress@v0` runs `plan` on pull requests and `push` on pushes to the default branch,
writes the output to the job summary, and after a push saves the manifest to a branch with a pull
request to merge it. See the
[repository README](https://github.com/KarolNov/linopress#github-action) for the workflow and inputs.

## Programmatic use

The engine is exported too: `linopress-cli` (sync engine), `linopress-cli/config`,
`linopress-cli/linear`, `linopress-cli/markdown` and `linopress-cli/typedoc`. These APIs may change
before 1.0.

## License

[MIT](https://github.com/KarolNov/linopress/blob/main/LICENSE)
