import { describe, expect, it } from "vitest";
import { contentHash } from "./hash.ts";
import { rewriteLinks } from "./links.ts";
import type { DocNode } from "./model.ts";
import { mapProse } from "./prose.ts";
import { renderDoc } from "./render.ts";
import { applyTransforms, stripHtmlAnchors, unlinkInPageLinks } from "./transforms.ts";

describe("mapProse", () => {
  it("skips fenced code and masks inline code", () => {
    const md = "a `a` a\n```\na\n```\na";
    expect(mapProse(md, (l) => l.replaceAll("a", "b"))).toBe("b `a` b\n```\na\n```\nb");
  });

  it("skips fences inside blockquotes and list items", () => {
    const md = "> ```md\n> [x](#a) a\n> ```\n- item\n\n    ```\n    a\n    ```\na";
    expect(mapProse(md, (l) => l.replaceAll("a", "b"))).toBe(
      "> ```md\n> [x](#a) a\n> ```\n- item\n\n    ```\n    a\n    ```\nb",
    );
  });

  it("does not close a fence on a line with an info string", () => {
    const md = "```\na\n```js\na\n```\na";
    expect(mapProse(md, (l) => l.replaceAll("a", "b"))).toBe("```\na\n```js\na\n```\nb");
  });

  it("closes inline code only on a backtick run of the same length", () => {
    expect(mapProse("x `a``b` a", (l) => l.replaceAll("a", "b"))).toBe("x `a``b` b");
  });

  it("handles double-backtick spans containing backticks", () => {
    expect(mapProse("x ``a ` a`` x", (l) => l.replaceAll("a", "b"))).toBe("x ``a ` a`` x");
  });
});

describe("stripHtmlAnchors", () => {
  it("removes anchors and the space after them, including in table cells", () => {
    const md = [
      "| Property | Type |",
      "| ------ | ------ |",
      '| <a id="property-apikey"></a> `apiKey` | `string` |',
      '| <a id="type-parameter-t"></a> T | - |',
    ].join("\n");
    expect(stripHtmlAnchors(md)).toBe(
      ["| Property | Type |", "| ------ | ------ |", "| `apiKey` | `string` |", "| T | - |"].join(
        "\n",
      ),
    );
  });

  it("handles name= anchors and leaves other HTML alone", () => {
    expect(stripHtmlAnchors('<a name="x"></a>Title <a href="https://x.test">x</a>')).toBe(
      'Title <a href="https://x.test">x</a>',
    );
  });

  it("leaves anchors inside code alone", () => {
    const md = '```html\n<a id="keep"></a>\n```\nInline `<a id="keep"></a>` too';
    expect(stripHtmlAnchors(md)).toBe(md);
  });
});

describe("unlinkInPageLinks", () => {
  it("replaces in-page links with their text", () => {
    expect(unlinkInPageLinks("See [BillingClient](#billingclient) and [options](#options).")).toBe(
      "See BillingClient and options.",
    );
  });

  it("keeps inline code formatting of the link text", () => {
    expect(unlinkInPageLinks("| [`BillingClientOptions`](#billingclientoptions) |")).toBe(
      "| `BillingClientOptions` |",
    );
  });

  it("leaves cross-doc links, images and code alone", () => {
    const md = "[m](money.md#money) ![img](#x) `[a](#b)`\n```\n[a](#b)\n```";
    expect(unlinkInPageLinks(md)).toBe(md);
  });
});

describe("cross-doc fragments", () => {
  const urlFor = (p: string) =>
    p === "money.md" ? "https://linear.app/x/document/money" : undefined;

  it("drops #fragment from rewritten links, also when the text is inline code", () => {
    expect(rewriteLinks("[`Money`](money.md#money)", "client.md", urlFor).content).toBe(
      "[`Money`](https://linear.app/x/document/money)",
    );
  });

  it("keeps fragments when asked, and on links it can't resolve", () => {
    expect(
      rewriteLinks("[m](money.md#money)", "a.md", urlFor, { keepFragments: true }).content,
    ).toBe("[m](https://linear.app/x/document/money#money)");
    expect(rewriteLinks("[g](gone.md#x)", "a.md", urlFor).content).toBe("[g](gone.md#x)");
  });
});

describe("render pipeline", () => {
  const node: DocNode = {
    path: "client.md",
    title: "client",
    parentPath: null,
    sortOrder: 0,
    content:
      '| <a id="property-amount"></a> `amount` | [`Money`](money.md#money) |\n\nSee [BillingClient](#billingclient).\n',
  };
  const urlFor = () => "https://linear.app/x/document/money";

  const linear = [stripHtmlAnchors, unlinkInPageLinks];

  it("applies the given transforms before link rewriting", () => {
    expect(renderDoc(node, { urlFor, transforms: linear }).content).toBe(
      "| `amount` | [`Money`](https://linear.app/x/document/money) |\n\nSee BillingClient.\n",
    );
  });

  it("hashes exactly the body it sends (never what the target returns)", () => {
    const rendered = renderDoc(node, { urlFor, footer: () => "_footer_" });
    expect(rendered.hash).toBe(contentHash(rendered.content.replace(/\n\n_footer_$/, "")));
    // Linear's read-back reformats tables; that must not be treated as the same content.
    expect(contentHash("| a |\n| -- |")).not.toBe(contentHash("| a |\n| ------ |"));
  });

  it("defaults to Linear's clean-up, [] applies none, and transforms compose", () => {
    expect(renderDoc(node, { urlFor }).content).toBe(
      renderDoc(node, { urlFor, transforms: linear }).content,
    );
    expect(renderDoc(node, { urlFor, transforms: [] }).content).toContain(
      '<a id="property-amount"></a>',
    );
    expect(renderDoc(node, { urlFor, transforms: [] }).content).toContain(
      "[BillingClient](#billingclient)",
    );
    expect(applyTransforms("[a](#b)", [...linear, (md) => md.toUpperCase()])).toBe("A");
  });
});
