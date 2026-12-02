import { defineConfig } from "cf/config";

// The VitePress site in site/ (Linopress's public edition), served as an assets-only Worker.
// The Docs workflow deploys it with `cf deploy site/.vitepress/dist` on every push to main.
export default defineConfig({
  worker: {
    name: "linopress-docs",
    compatibilityDate: "2026-12-02",
    assets: {
      // VitePress writes `api/foo.html` for the clean URL `/api/foo`, and a 404.html.
      htmlHandling: "auto-trailing-slash",
      notFoundHandling: "404-page",
    },
    // The custom domain, linopress.karolnov.dev, is attached in the Cloudflare dashboard (Worker →
    // Settings → Domains & Routes), so the deploy token needs no zone permissions.
  },
});
