import { defineConfig } from "vitepress";

const api = [
  { text: "Overview", link: "/api/" },
  { text: "linopress-cli", link: "/api/linopress-cli" },
  { text: "linopress-cli/config", link: "/api/linopress-cli/config" },
  { text: "linopress-cli/linear", link: "/api/linopress-cli/linear" },
  { text: "linopress-cli/markdown", link: "/api/linopress-cli/markdown" },
  { text: "linopress-cli/typedoc", link: "/api/linopress-cli/typedoc" },
];

const guide = [
  { text: "Getting started", link: "/guide/getting-started" },
  { text: "Configuration", link: "/guide/configuration" },
  { text: "GitHub Action", link: "/guide/github-action" },
];

// The pages in api/ are written by `linopress push public` (pnpm docs:api), not by hand.
export default defineConfig({
  title: "Linopress",
  description:
    "Public and internal API docs from one TypeDoc run: Markdown for your site, Linear Documents for your team.",
  head: [["link", { rel: "icon", type: "image/svg+xml", href: "/favicon.svg" }]],
  cleanUrls: true,
  lastUpdated: false,
  sitemap: { hostname: "https://linopress.karolnov.dev" },
  // Linopress names the edition's index page README.md.
  rewrites: { "api/README.md": "api/index.md" },
  themeConfig: {
    logo: "/favicon.svg",
    nav: [
      { text: "Guide", link: "/guide/getting-started", activeMatch: "/guide/" },
      { text: "API reference", link: "/api/", activeMatch: "/api/" },
      { text: "npm", link: "https://www.npmjs.com/package/linopress-cli" },
    ],
    sidebar: {
      "/guide/": [
        { text: "Guide", items: guide },
        { text: "API reference", items: api },
      ],
      "/api/": [
        { text: "Guide", items: guide, collapsed: true },
        { text: "API reference", items: api },
      ],
    },
    outline: { level: [2, 3] },
    search: { provider: "local" },
    socialLinks: [{ icon: "github", link: "https://github.com/KarolNov/linopress" }],
    footer: { message: "MIT licensed. Not made by or affiliated with Linear." },
  },
});
