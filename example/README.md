# Example: Acme Billing

A small TypeScript SDK documented with Linopress. Use it as a reference setup, and as the fixture
the tests and CI run against.

The code is built to exercise the Markdown output: tables in comments, `@example` blocks, `{@link}`
across modules, `@deprecated`, GitHub alerts, mermaid, an image (`media/invoice-lifecycle.png`, on
`Invoice`), and `@internal` on a whole module
(`src/internal/retry.ts`), a method and a property.

## Setup

- `typedoc.json`: TypeDoc options for every edition. `outputFileStrategy: "modules"` gives one page
  per module.
- `linopress.config.ts`: two editions from that file. `internal` goes to Linear with everything;
  `public` adds `typedocOptions: { excludeInternal: true }` and goes to Markdown files in `docs/api/`.

## Try it

From the repo root, build the CLI once (`pnpm install && pnpm build`), then:

```bash
pnpm --filter linopress-example plan    # both editions: internal (5 pages), public (4, no internal/retry)
pnpm --filter linopress-example docs    # write the public edition to docs/api/
pnpm --filter linopress-example print   # the Markdown each Linear doc would get
```

`docs/api/` is gitignored here; a real project would commit it next to its VitePress config, or
generate it in CI. Linopress lists the files it wrote in `docs/api/.linopress.json` and only ever
deletes those, so hand-written pages in the same folder are safe.

To publish both editions, the internal one to a Linear team (this creates real documents):

```bash
export LINEAR_API_KEY=lin_api_…   # personal API key
export LINOPRESS_TEAM=<teamId>    # `pnpm linear:whoami` at the repo root lists teams
pnpm --filter linopress-example plan
pnpm --filter linopress-example push    # linopress push --all
```

`push` writes `.linopress-manifest.json` here (gitignored), recording which Linear doc belongs to
which page, and which uploaded file belongs to which image. The first push uploads the lifecycle
diagram; later pushes upload nothing unless the PNG changes.
