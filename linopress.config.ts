import { defineConfig } from "linopress-cli/config";

// Linopress documents itself with the published linopress-cli (a root devDependency), not the
// workspace build. LINOPRESS_TEAM is the Linear team the internal edition goes to; without it
// (locally, or a missing repository variable) the internal edition can be planned, not pushed.
const team = process.env["LINOPRESS_TEAM"] || undefined;

export default defineConfig({
  editions: {
    // Every module of every package, @internal included: synced to Linear Documents.
    internal: {
      typedoc: "typedoc.internal.json",
      title: "Linopress (internal)",
      target: "linear",
      team,
    },
    // The linopress-cli exports without @internal: Markdown for the VitePress site in site/.
    public: {
      typedoc: "typedoc.public.json",
      title: "API Reference",
      target: "markdown",
      out: "site/api",
    },
  },
});
