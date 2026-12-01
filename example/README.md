# Example: Acme Billing

A small TypeScript SDK documented with Linopress. Use it as a reference setup, and as the fixture
the tests and CI run against.

The code is built to exercise the Markdown output: tables in comments, `@example` blocks, `{@link}`
across modules, `@deprecated`, GitHub alerts, mermaid, an image (`media/invoice-lifecycle.png`, on
`Invoice`), and `@internal` on a whole module
(`src/internal/retry.ts`), a method and a property.

## Setup

- `typedoc.internal.json` / `typedoc.public.json`: the same TypeDoc options except `excludeInternal`.
  `outputFileStrategy: "modules"` gives one page per module.
- `linopress.config.ts`: two editions built from those configs.

## Try it

From the repo root, build the CLI once (`pnpm install && pnpm build`), then:

```bash
pnpm --filter linopress-example plan          # internal edition: 5 pages, nested under the index
pnpm --filter linopress-example plan:public   # public edition: 4 pages, no internal/retry
pnpm --filter linopress-example print         # the Markdown each Linear doc would get
```

To sync the internal edition to a Linear team (this creates real documents):

```bash
export LINEAR_API_KEY=lin_api_…   # personal API key
export LINOPRESS_TEAM=<teamId>    # `pnpm linear:whoami` at the repo root lists teams
pnpm --filter linopress-example plan
pnpm --filter linopress-example push
```

`push` writes `.linopress-manifest.json` here (gitignored), recording which Linear doc belongs to
which page, and which uploaded file belongs to which image. The first push uploads the lifecycle
diagram; later pushes upload nothing unless the PNG changes.
