import { describe, expect, it } from "vitest";
import { resolveLinkPath, rewriteLinks } from "./links.ts";

const urls: Record<string, string> = {
  "README.md": "https://linear.app/x/document/index",
  "money.md": "https://linear.app/x/document/money",
  "internal/retry.md": "https://linear.app/x/document/retry",
};
const urlFor = (p: string) => urls[p];

describe("resolveLinkPath", () => {
  it("resolves relative to the linking page", () => {
    expect(resolveLinkPath("internal/retry.md", "../money.md")).toBe("money.md");
    expect(resolveLinkPath("client.md", "./internal/retry.md")).toBe("internal/retry.md");
    expect(resolveLinkPath("client.md", "money.md")).toBe("money.md");
  });

  it("decodes percent-encoding", () => {
    expect(resolveLinkPath("a.md", "my%20page.md")).toBe("my page.md");
  });

  it("ignores absolute, root-relative and escaping links", () => {
    expect(resolveLinkPath("a.md", "https://example.com/x.md")).toBeNull();
    expect(resolveLinkPath("a.md", "/abs.md")).toBeNull();
    expect(resolveLinkPath("a.md", "../outside.md")).toBeNull();
  });
});

describe("rewriteLinks", () => {
  it("rewrites relative .md links and keeps anchors and titles", () => {
    const md = 'See [Money](money.md#money) and [retry](internal/retry.md "Retry docs").';
    expect(rewriteLinks(md, "client.md", urlFor).content).toBe(
      'See [Money](https://linear.app/x/document/money#money) and [retry](https://linear.app/x/document/retry "Retry docs").',
    );
  });

  it("resolves links from nested pages", () => {
    const { content } = rewriteLinks("[home](../README.md)", "internal/retry.md", urlFor);
    expect(content).toBe("[home](https://linear.app/x/document/index)");
  });

  it("leaves external links and non-md links alone", () => {
    const md = "[a](https://example.com/a.md) [b](image.png) [c](#local)";
    expect(rewriteLinks(md, "client.md", urlFor)).toEqual({ content: md, unresolved: [] });
  });

  it("reports and keeps links to unknown pages", () => {
    const md = "[gone](removed.md#x) [gone again](./removed.md)";
    expect(rewriteLinks(md, "client.md", urlFor)).toEqual({
      content: md,
      unresolved: ["removed.md"],
    });
  });

  it("skips fenced code blocks and inline code", () => {
    const md = [
      "Before [m](money.md)",
      "```md",
      "[m](money.md)",
      "```",
      "Inline `[m](money.md)` stays",
      "~~~",
      "[m](money.md)",
      "~~~",
      "After [m](money.md)",
    ].join("\n");
    const out = rewriteLinks(md, "client.md", urlFor).content.split("\n");
    expect(out[0]).toBe("Before [m](https://linear.app/x/document/money)");
    expect(out[2]).toBe("[m](money.md)");
    expect(out[4]).toBe("Inline `[m](money.md)` stays");
    expect(out[6]).toBe("[m](money.md)");
    expect(out[8]).toBe("After [m](https://linear.app/x/document/money)");
  });

  it("handles TypeDoc-style links inside tables", () => {
    const md = "| [`Money`](money.md#money) | x |";
    expect(rewriteLinks(md, "client.md", urlFor).content).toBe(
      "| [`Money`](https://linear.app/x/document/money#money) | x |",
    );
  });
});
