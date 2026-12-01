import { defineConfig } from "linopress-cli/config";

// Set LINOPRESS_TEAM to a Linear team id to plan or push the internal edition against it.
const team = process.env["LINOPRESS_TEAM"];

export default defineConfig({
  editions: {
    // Everything, including @internal APIs: synced to Linear Documents, nested under an index doc.
    internal: {
      typedoc: "typedoc.internal.json",
      title: "Acme Billing API (internal)",
      ...(team ? { linear: { team } } : {}),
    },
    // @internal excluded: the Markdown for a public docs site.
    public: {
      typedoc: "typedoc.public.json",
      title: "Acme Billing API",
    },
  },
});
