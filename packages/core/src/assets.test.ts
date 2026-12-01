import { describe, expect, it } from "vitest";
import {
  assetHash,
  collectAssets,
  contentTypeFor,
  findImages,
  pendingAssetUrl,
  rewriteImages,
  uploadedUrl,
} from "./assets.ts";
import { renderDoc } from "./render.ts";

const bytes = (text: string) => new TextEncoder().encode(text);

describe("findImages", () => {
  it("finds relative images, resolved against the page, in order of first use", () => {
    const md = [
      "![Flow](./_media/flow.png) and ![again](_media/flow.png)",
      '![Logo](../_media/logo.svg "The logo")',
      "![spaced](<_media/my diagram.png>)",
      "![encoded](_media/my%20diagram.png)",
    ].join("\n");
    expect(findImages(md, "internal/retry.md")).toEqual([
      "internal/_media/flow.png",
      "_media/logo.svg",
      "internal/_media/my diagram.png",
    ]);
  });

  it("ignores images in fenced blocks and inline code", () => {
    const md = [
      "```md",
      "![in fence](./fence.png)",
      "```",
      "`![in span](./span.png)` but ![real](./real.png)",
      "  ~~~",
      "  ![indented fence](./tilde.png)",
      "  ~~~",
    ].join("\n");
    expect(findImages(md, "a.md")).toEqual(["real.png"]);
  });

  it("ignores URLs, root-relative paths, paths outside the edition and links to pages", () => {
    const md = [
      "![remote](https://example.com/x.png)",
      "![data](data:image/png;base64,AAAA)",
      "![root](/abs.png)",
      "![outside](../../outside.png)",
      "[a page](./doc.md) [a folder](./dir/) [remote](https://example.com/spec.pdf)",
    ].join("\n");
    expect(findImages(md, "a.md")).toEqual([]);
  });

  it("finds HTML images (src and srcset) and links to files", () => {
    const md = [
      '<img src="_media/flow.png" width="400"> <IMG alt=x SRC=\'./_media/b.png\'>',
      '<img srcset="_media/s1.png 1x, _media/s2.png 2x, https://x.test/r.png 3x">',
      'See [the spec](_media/spec.pdf) and `<img src="_media/code.png">`.',
    ].join("\n");
    expect(findImages(md, "a.md")).toEqual([
      "_media/flow.png",
      "_media/b.png",
      "_media/s1.png",
      "_media/s2.png",
      "_media/spec.pdf",
    ]);
  });

  it("allows brackets in alt text and balanced or escaped parens in the destination", () => {
    const md = "![a [b] c](x.png) ![x](diagram_(v2).png) ![y](esc\\(1\\).png)";
    expect(findImages(md, "p.md")).toEqual(["x.png", "diagram_(v2).png", "esc(1).png"]);
  });

  it("drops queries and fragments from the file path", () => {
    expect(findImages("![x](./a.png?v=2) ![y](./a.png#frag)", "p.md")).toEqual(["a.png"]);
  });
});

describe("rewriteImages", () => {
  const urls: Record<string, string> = { "_media/flow.png": "https://uploads.test/flow" };
  const urlFor = (p: string) => urls[p];

  it("points images at their URLs, keeping alt text and titles", () => {
    const { content, missing } = rewriteImages(
      '![Flow](./_media/flow.png "Invoice flow")\n',
      "client.md",
      urlFor,
    );
    expect(content).toBe('![Flow](https://uploads.test/flow "Invoice flow")\n');
    expect(missing).toEqual([]);
  });

  it("leaves code alone, and missing images as written (reported)", () => {
    const md = [
      "```",
      "![Flow](./_media/flow.png)",
      "```",
      "`![Flow](./_media/flow.png)` ![Gone](./_media/gone.png) ![Flow](_media/flow.png)",
    ].join("\n");
    const { content, missing } = rewriteImages(md, "client.md", urlFor);
    expect(content).toBe(
      [
        "```",
        "![Flow](./_media/flow.png)",
        "```",
        "`![Flow](./_media/flow.png)` ![Gone](./_media/gone.png) ![Flow](https://uploads.test/flow)",
      ].join("\n"),
    );
    expect(missing).toEqual(["_media/gone.png"]);
  });

  it("works inside a link (a clickable image)", () => {
    const { content } = rewriteImages("[![Flow](_media/flow.png)](./client.md)", "a.md", urlFor);
    expect(content).toBe("[![Flow](https://uploads.test/flow)](./client.md)");
  });

  it("rewrites HTML images and file links, keeping other attributes", () => {
    const urls2: Record<string, string> = {
      ...urls,
      "_media/spec.pdf": "https://uploads.test/spec",
    };
    const md = [
      '<img src="_media/flow.png" width="400">',
      "<img srcset='_media/flow.png 1x, _media/gone.png 2x'>",
      "[![Flow](_media/flow.png)](_media/spec.pdf) [page](./client.md)",
    ].join("\n");
    const { content, missing } = rewriteImages(md, "a.md", (p) => urls2[p]);
    expect(content).toBe(
      [
        '<img src="https://uploads.test/flow" width="400">',
        "<img srcset='https://uploads.test/flow 1x, _media/gone.png 2x'>",
        "[![Flow](https://uploads.test/flow)](https://uploads.test/spec) [page](./client.md)",
      ].join("\n"),
    );
    expect(missing).toEqual(["_media/gone.png"]);
  });
});

describe("asset hashing", () => {
  it("hashes bytes: equal bytes, equal hash", () => {
    expect(assetHash(bytes("png"))).toBe(assetHash(bytes("png")));
    expect(assetHash(bytes("png"))).not.toBe(assetHash(bytes("png2")));
    expect(assetHash(bytes("png"))).toMatch(/^[0-9a-f]{16}$/);
  });

  it("gives a changed file a different pending URL", () => {
    const a = pendingAssetUrl({ path: "_media/x.png", hash: assetHash(bytes("1")) });
    const b = pendingAssetUrl({ path: "_media/x.png", hash: assetHash(bytes("2")) });
    expect(a).not.toBe(b);
  });

  it("picks the content type from the extension", () => {
    expect(contentTypeFor("_media/a.PNG")).toBe("image/png");
    expect(contentTypeFor("b.svg")).toBe("image/svg+xml");
    expect(contentTypeFor("c.jpeg")).toBe("image/jpeg");
    expect(contentTypeFor("d.bin")).toBe("application/octet-stream");
  });
});

describe("collectAssets", () => {
  it("reads each referenced image once and reports missing ones", async () => {
    const files: Record<string, string> = { "_media/flow.png": "flow-bytes" };
    const reads: string[] = [];
    const { assets, missing } = await collectAssets(
      [
        { path: "client.md", content: "![a](_media/flow.png) ![b](_media/gone.png)" },
        { path: "internal/retry.md", content: "![a](../_media/flow.png)" },
      ],
      async (path) => {
        reads.push(path);
        const text = files[path];
        return text === undefined ? undefined : bytes(text);
      },
    );
    expect(reads).toEqual(["_media/flow.png", "_media/gone.png"]);
    expect(missing).toEqual(["_media/gone.png"]);
    expect(assets.get("_media/flow.png")).toMatchObject({
      path: "_media/flow.png",
      hash: assetHash(bytes("flow-bytes")),
      contentType: "image/png",
    });
  });
});

describe("uploadedUrl", () => {
  const asset = { path: "a.png", hash: "h1", contentType: "image/png", data: bytes("") };

  it("reuses the path's upload only while the bytes are unchanged", () => {
    expect(uploadedUrl({ "a.png": { hash: "h1", url: "u1" } }, asset)).toBe("u1");
    expect(uploadedUrl({ "a.png": { hash: "h0", url: "u0" } }, asset)).toBeUndefined();
  });

  it("reuses an upload of the same bytes under another path", () => {
    expect(uploadedUrl({ "old.png": { hash: "h1", url: "u1" } }, asset)).toBe("u1");
  });
});

describe("renderDoc with images", () => {
  const node = {
    path: "client.md",
    title: "client",
    content: "![Flow](_media/flow.png)\n",
    parentPath: null,
    sortOrder: 0,
  };

  it("hashes the body with the image URL, so a new upload is a content change", () => {
    const a = renderDoc(node, { urlFor: () => undefined, assetUrlFor: () => "https://u/1" });
    const b = renderDoc(node, { urlFor: () => undefined, assetUrlFor: () => "https://u/2" });
    expect(a.content).toBe("![Flow](https://u/1)\n");
    expect(a.hash).not.toBe(b.hash);
  });

  it("leaves images alone without assetUrlFor", () => {
    const r = renderDoc(node, { urlFor: () => undefined });
    expect(r.content).toBe(node.content);
    expect(r.missingImages).toEqual([]);
  });
});
