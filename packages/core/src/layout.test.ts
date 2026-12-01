import { describe, expect, it } from "vitest";
import { layoutPages } from "./layout.ts";
import type { Page } from "./model.ts";

const pages: Page[] = [
  { path: "money.md", title: "money", content: "m" },
  { path: "README.md", title: "acme-billing", content: "index" },
  { path: "client.md", title: "client", content: "c" },
];

describe("layoutPages", () => {
  it("nests every page under the index by default", () => {
    const nodes = layoutPages(pages, { mode: "nested", rootTitle: "API Reference" });
    expect(nodes.map((n) => [n.path, n.title, n.parentPath, n.sortOrder])).toEqual([
      ["README.md", "API Reference", null, 0],
      ["client.md", "client", "README.md", 1],
      ["money.md", "money", "README.md", 2],
    ]);
  });

  it("flat mode keeps everything top-level with prefixed titles", () => {
    const nodes = layoutPages(pages, { mode: "flat", rootTitle: "API" });
    expect(nodes.map((n) => [n.path, n.title, n.parentPath, n.sortOrder])).toEqual([
      ["README.md", "API", null, 0],
      ["client.md", "API · client", null, 1],
      ["money.md", "API · money", null, 2],
    ]);
  });

  it("synthesizes an index when the source has none", () => {
    const [root] = layoutPages(pages.slice(0, 1), { mode: "nested", rootTitle: "API" });
    expect(root?.content).toBe("- [money](money.md)\n");
  });

  it("synthesizes index links relative to a nested index path, URL-encoded", () => {
    const [root] = layoutPages(
      [
        { path: "docs/client.md", title: "client", content: "c" },
        { path: "my page (v2).md", title: "v2", content: "v" },
      ],
      { mode: "nested", rootTitle: "API", indexPath: "docs/index.md" },
    );
    expect(root?.content).toBe("- [client](client.md)\n- [v2](../my%20page%20%28v2%29.md)\n");
  });

  it("rejects duplicate paths", () => {
    expect(() =>
      layoutPages([pages[0], pages[0]] as Page[], { mode: "flat", rootTitle: "A" }),
    ).toThrow(/Duplicate/);
  });
});
