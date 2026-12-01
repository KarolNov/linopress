import { defineConfig } from "linopress-cli/config";

// Set LINOPRESS_TEAM to a Linear team id to push the internal edition to it. Without it, the
// internal edition can still be planned and printed.
// An empty value (e.g. a missing CI secret) counts as unset.
const team = process.env["LINOPRESS_TEAM"] || undefined;

export default defineConfig({
  editions: {
    // Everything, including @internal APIs: synced to Linear Documents, nested under an index doc.
    internal: {
      typedoc: "typedoc.json",
      title: "Acme Billing API (internal)",
      target: "linear",
      team,
    },
    // @internal left out: Markdown files for a public docs site (VitePress or any other).
    public: {
      typedoc: "typedoc.json",
      typedocOptions: { excludeInternal: true },
      title: "Acme Billing API",
      target: "markdown",
      out: "docs/api",
    },
  },
});
