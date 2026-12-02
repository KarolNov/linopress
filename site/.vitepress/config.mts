import { defineConfig } from "vitepress";

// The API pages in api/ are written by `linopress push public` (pnpm docs:api), not by hand.
export default defineConfig({
  title: "Linopress",
  description:
    "Turn TypeScript doc comments into editions: a public docs site and an internal reference in Linear Documents.",
  cleanUrls: true,
  sitemap: { hostname: "https://linopress.karolnov.dev" },
  // Linopress names the edition's index page README.md.
  rewrites: { "api/README.md": "api/index.md" },
  themeConfig: {
    nav: [
      { text: "API Reference", link: "/api/" },
      { text: "npm", link: "https://www.npmjs.com/package/linopress-cli" },
    ],
    sidebar: {
      "/api/": [
        {
          text: "API Reference",
          items: [
            { text: "Overview", link: "/api/" },
            { text: "linopress-cli", link: "/api/linopress-cli" },
            { text: "linopress-cli/config", link: "/api/linopress-cli/config" },
            { text: "linopress-cli/linear", link: "/api/linopress-cli/linear" },
            { text: "linopress-cli/markdown", link: "/api/linopress-cli/markdown" },
            { text: "linopress-cli/typedoc", link: "/api/linopress-cli/typedoc" },
          ],
        },
      ],
    },
    socialLinks: [{ icon: "github", link: "https://github.com/KarolNov/linopress" }],
    footer: { message: "Generated from the source's doc comments with Linopress." },
  },
});
