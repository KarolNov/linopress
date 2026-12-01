# Spike findings: TypeDoc Markdown → Linear Documents

Milestone 1 ("Validation"). The throwaway spike scripts were replaced by `packages/*` in milestone 2.
They live in git history (commit 9b8dded); its library is now [`example/`](../example). The live-API
checks are kept as `pnpm linear:whoami` and `pnpm linear:introspect`.

## Example lib

`example/src` (then `spike/example-lib/src`) is a small "Acme Billing" SDK built to stress the Markdown output:
tables in comments, `@example` blocks, `{@link}` across modules, `@deprecated`, GitHub alerts,
mermaid, and `@internal` on a whole module, a method and a property.

TypeDoc config: `outputFileStrategy: "modules"` → one page per module (5 internal, 4 public).

## What to check in Linear

| TypeDoc output         | Example                                         | Question                            |
| ---------------------- | ----------------------------------------------- | ----------------------------------- |
| HTML anchors in tables | `<a id="property-apikey"></a>`                  | Stripped, escaped as text, or kept? |
| H4–H6 headings         | `##### createInvoice()`                         | Does Linear render below H3?        |
| GitHub alerts          | `> [!NOTE]`                                     | Plain quote or callout?             |
| Mermaid                | ` ```mermaid ` in `internal/retry`              | Diagram or code block?              |
| Escaped generics       | `` `Promise`\<`T`\> ``                          | Backslash visible?                  |
| Strikethrough          | `~~pay()~~`                                     | Rendered?                           |
| `***` rule             | between classes                                 | Rendered as divider?                |
| Doc links + anchors    | `https://linear.app/…/document/…#billingclient` | Do in-doc anchors work at all?      |

## Findings

### Live API introspection (2026-12-01)

The published `schema.graphql` lags behind the live API. Its create input has none of
`parentDocumentId`, `teamId` or `subDocumentSortOrder`, but the live API accepts all three:

| Field                            | Published schema | Live `DocumentCreateInput` | Live `DocumentUpdateInput`                        |
| -------------------------------- | ---------------- | -------------------------- | ------------------------------------------------- |
| `parentDocumentId`               | absent           | **present**                | **present** (re-parenting)                        |
| `subDocumentSortOrder`           | absent           | **present**                | **present**                                       |
| `teamId`                         | absent           | **present**                | **present**                                       |
| `initiativeId`                   | absent           | absent                     | absent (but `Document.initiative` exists on read) |
| `ownerId`, `id` (client-side id) | —                | present                    | `ownerId` only                                    |
| `trashed`, `hiddenAt`            | —                | —                          | present on update                                 |

Other notes:

- `documentDelete(ifParentDocumentId, id)`: conditional delete, handy for safe cleanup.
- `documentUpdateGeneralAccess` / `documentUpdateWorkspaceAccess` take `applyToSubDocuments`.
- Client-supplied `id` on create could make the first sync deterministic (pre-generate UUIDs into the manifest).

### First push (2026-12-01)

`push --team <WTA> --dir out/internal --nest` created 5 docs in team WTA:
[API · Index](https://linear.app/karol-nov/document/api-index-03402ee80f5a) as the root, and 4 module pages
nested under it. A read-back through the API confirmed `parentDocument`, `team` and
`subDocumentSortOrder` were all set as sent. **Team docs and nesting both work in production via a personal API key.**

### Rendering

Everything rendered well in Linear: tables (including the `<a id>` anchors TypeDoc puts inside them),
H4–H6 headings, code blocks, GitHub alerts, mermaid, escaped generics, strikethrough, rules, and
links rewritten to point at other docs. No Markdown post-processing is needed for v1.

## Decisions for the real build

- **Nesting by default.** The index doc is the parent and module pages are children.
  `--flat` is an opt-in fallback that uses title prefixes plus `sortOrder`.
- **Containers:** both `teamId` and `projectId`. Team docs are the natural home for an API reference.
- **Two passes:** create or resolve every doc first, then rewrite `.md` links to doc URLs.
  This worked as planned.
- **Manifest + content hash:** a page is updated only when its content changes. The spike's
  `.linopress-manifest.json` format is a good starting point.
- **Editions:** TypeDoc's `excludeInternal` plus `outputFileStrategy: "modules"` gives the public/internal split
  with no custom parsing.
- **Watch:** the published SDK schema lacks the tree/team fields (see Findings), so `@linear/sdk`'s typed
  inputs won't include them. Use the raw GraphQL client for document mutations, or cast, until the schema is fixed.
