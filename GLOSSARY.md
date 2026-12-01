# Glossary

The words Linopress code and docs use, and what they mean here.

**Edition**: One rendering of a codebase's docs for one audience, with its own source and target. Typically `public` (TypeDoc with `excludeInternal: true`, written as Markdown files for a docs site) and `internal` (with `@internal` APIs, synced to Linear). Configured in `linopress.config.ts` under `editions`; `--all` runs a command for each.

**Source**: Where an edition's pages come from. Today: TypeDoc + typedoc-plugin-markdown (`@linopress/typedoc`), either run by Linopress (`--typedoc typedoc.json`) or read from a folder of already-generated Markdown (`--dir`).

**Page**: One Markdown file a source produces (for TypeDoc, one module), identified by its edition-relative POSIX `path` (`client.md`, `internal/retry.md`). The path is the identity across runs: rename the file and Linopress sees one archive plus one create.

**Index page**: The edition's entry page (`README.md`). It becomes the root doc in nested layout.

**Layout**: How pages are arranged in the target. `nested` (default): the index doc is the parent and every other page is a sub-document. `flat` (`--flat`): every doc is top-level and titles get a `<root title> · ` prefix so they group together.

**Doc node**: A page placed in the layout: title, parent path, sort order. The unit the engine plans and applies.

**Target**: Where an edition is published, set per edition with `target`. `linear`: Linear Documents, behind the `DocumentTarget` interface (create, update, archive), which `@linopress/linear` implements over Linear's GraphQL API (tests use `FakeTarget`). `markdown`: files in an `out` folder (`@linopress/markdown`). Each target picks its own transforms.

**Transform**: A Markdown → Markdown clean-up step run on every page before hashing and publishing. Chosen by the target: Linear's (`linearTransforms`) strip `<a id>` anchors and unlink in-page `#` links; the Markdown target runs none, since anchors work on a normal site.

**Output record**: `<out>/.linopress.json`, the list of files the Markdown target wrote to its folder. Only files in it are deleted when their pages go away; everything else in the folder is left alone. Files are compared with what's on disk, not with a stored hash, so a generated file edited by hand is put back.

**Container**: The team or project that holds an edition's docs in Linear (`team:<id>` / `project:<id>`).

**Manifest**: `.linopress-manifest.json`: Linear sync state per container, mapping each page path to its doc id, URL, title, position and content hash, and each asset path to its byte hash and upload URL. It is how Linopress knows what it created, so it can update in place and archive what disappeared. Commit it, or keep it where CI can read and write it.

**Asset**: A local file a page embeds as an image (`![alt](_media/diagram.png)`; TypeDoc copies images referenced in doc comments to `_media/`). Linopress uploads it to Linear's storage and points the reference at the returned URL. The manifest records each asset's byte hash and URL, so an unchanged image is never uploaded again. A missing image is left as written and reported by `plan`.

**Content hash**: Hash of a doc's final body (links and images rewritten, footer excluded, whitespace normalized). A doc is updated only when its hash, title or position changed. A changed image gets a new upload URL, so it changes the hash of every page that embeds it. The footer carries the commit sha, so excluding it keeps a new commit from re-pushing every doc.

**Footer**: The note appended to every doc: the source files the page was generated from (TypeDoc's reflection for the module, e.g. `src/client.ts`), linked to the code on GitHub at the synced commit, and a reminder to edit the repo instead. The repository comes from the config's `repository` or the git `origin` remote; without either, files are named but not linked.

**Plan**: The dry-run diff of an edition against its target. For Linear, between doc nodes and the manifest: `create`, `update` (content or title), `move` (parent or sort order only), `archive`, `unchanged`. For Markdown, between the files and the folder: `create`, `update`, `delete`, `unchanged`. `linopress plan` prints it.

**Apply** (`linopress push`): For Markdown, writes created and updated files, then deletes the files of removed pages (and folders left empty). For Linear, executes a sync in passes: (0) upload new or changed images; (1) create missing docs with a placeholder so every page has a URL; (2) rewrite relative `.md` links to doc URLs and update what changed; (3) archive docs whose pages are gone. Archive means Linear's trash (recoverable); Linopress never hard-deletes.
