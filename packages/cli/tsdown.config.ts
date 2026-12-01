import { defineConfig } from "tsdown";

// The @linopress/* workspace packages are devDependencies, so tsdown bundles them (code and
// types) into linopress-cli. TypeDoc stays external: it's an optional peer, loaded lazily.
export default defineConfig({
  entry: {
    cli: "src/cli.ts",
    index: "src/index.ts",
    config: "src/config.ts",
    linear: "src/linear.ts",
    markdown: "src/markdown.ts",
    typedoc: "src/typedoc.ts",
  },
  format: "esm",
  platform: "node",
  target: "node22",
  // package.json has "type": "module", so plain .js / .d.ts.
  fixedExtension: false,
  dts: { sourcemap: false },
  sourcemap: false,
  clean: true,
  external: ["typedoc", "typedoc-plugin-markdown"],
});
