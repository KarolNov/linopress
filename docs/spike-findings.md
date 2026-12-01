# Spike findings: TypeDoc Markdown → Linear Documents

Milestone 1 ("Validation"). The throwaway spike scripts were replaced by `packages/*` in milestone 2.
They live on the spike branch (`kn/linear-api-docs-spike-b37777`); its library becomes [`example/`](../example). The live-API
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

### Project docs, nesting and trash (2026-12-01)

Checked live in a throwaway project ("linopress nesting test", team WTA, since archived):

- **Nesting works in projects too.** `documentCreate` with `projectId` + `parentDocumentId` +
  `subDocumentSortOrder` set all three as sent (`team` is null on project docs). Un-nesting with
  `parentDocumentId: null` and re-nesting through `documentUpdate` both work.
- **`documentUpdate` with `trashed: true` is rejected** ("invalid trashed state": a document can't
  be trashed without being archived). `documentDelete` is Linear's trash action: the doc gets
  `trashed: true` and `archivedAt`, stays readable through `document(id)`, and is restorable
  from the UI. Calling it again on a trashed doc still succeeds.
- **Updates to a trashed doc succeed** and the payload's `document` reports `trashed: true`, so a
  target must check that state to notice docs trashed outside Linopress.
- **Unknown ids** fail with `Entity not found: Document` (`extensions.code: INPUT_ERROR`), for
  both `documentUpdate` and `document(id)`.

### Rendering

Checked on the live pages (rendered DOM in the browser + `document.content` read back over the API):

| TypeDoc output                                 | In Linear                                                                                                   | Verdict                                                     |
| ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| `<a id="property-…"></a>` in table cells       | **Shown as literal text** (`<a id="property-apikey"></a> apiKey`), no anchor element                        | ❌ strip before push                                        |
| `#billingclient` in-page anchor links          | Heading ids are Linear UUIDs, so `#slug` targets don't exist                                                | ❌ dead links: drop the anchor or link to the doc           |
| Cross-doc links `…/document/api-money-…#money` | Open the right doc, but the `#money` fragment does nothing                                                  | ⚠️ drop the fragment                                        |
| `**\`Internal\`**` badge                       | Kept as inline code `Internal`; the **bold is lost**                                                        | ⚠️ cosmetic, still visible                                  |
| `> [!NOTE]`                                    | Proper callout block (💡 icon)                                                                              | ✅                                                          |
| ` ```mermaid `                                 | Rendered as a diagram                                                                                       | ✅                                                          |
| H4–H6                                          | Rendered as h4/h5/h6                                                                                        | ✅                                                          |
| `` `Promise`\<`T`\> ``                         | Renders `Promise<T>`                                                                                        | ✅                                                          |
| `~~pay()~~`, `***`                             | Strikethrough and dividers                                                                                  | ✅                                                          |
| `\|` inside table cells (union types)          | **Renders correctly**, but the API read-back returns an unescaped `\|`, which breaks the table if re-parsed | ⚠️ never diff against `document.content`; hash what we send |
| `\| ------ \|` separators                      | Normalized to `\| -- \|` on read-back                                                                       | ⚠️ same: read-back is not byte-equal                        |

**So a Markdown transform step is needed for v1:** strip `<a id…></a>` and remove `#fragment` from links
(or map them to Linear heading ids, which would need a second read). Also, Linear's stored Markdown
is a lossy re-serialization. The manifest hash must be computed over the content we send, never over
what Linear returns.

Implemented in milestone 2 (`stripHtmlAnchors`, `unlinkInPageLinks` in `packages/core/src/transforms.ts`),
with fragments dropped from rewritten links. Since milestone 4 they are Linear's choice
(`linearTransforms` in `@linopress/linear`), not a global default: the Markdown target keeps anchors.

## Decisions for the real build

- **Nesting by default.** The index doc is the parent and module pages are children.
  `--flat` is an opt-in fallback that uses title prefixes plus `sortOrder`.
- **Containers:** both `teamId` and `projectId`. Team docs are the natural home for an API reference.
- **Two passes:** create or resolve every doc first, then rewrite `.md` links to doc URLs.
  This worked as planned.
- **Manifest + content hash:** a page is updated only when its content changes. Hash what we send, never Linear's read-back. The spike's
  `.linopress-manifest.json` format is a good starting point.
- **Editions:** TypeDoc's `excludeInternal` plus `outputFileStrategy: "modules"` gives the public/internal split
  with no custom parsing.
- **Watch:** the published SDK schema lacks the tree/team fields (see Findings), so `@linear/sdk`'s typed
  inputs won't include them. Use the raw GraphQL client for document mutations, or cast, until the schema is fixed.
