import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Asset, assetHash, type DocNode } from "@linopress/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  applyFiles,
  formatFilePlan,
  isEmptyFilePlan,
  type OutputFile,
  outputPath,
  planFiles,
  RECORD_FILE,
  readOutputState,
  renderMarkdownEdition,
} from "./index.ts";

const node = (path: string, title: string, content: string): DocNode => ({
  path,
  title,
  content,
  parentPath: path === "README.md" ? null : "README.md",
  sortOrder: 0,
});
const asset = (path: string, text: string): Asset => {
  const data = new TextEncoder().encode(text);
  return { path, hash: assetHash(data), contentType: "image/png", data };
};
const text = (file: OutputFile | undefined) => new TextDecoder().decode(file?.data);

describe("renderMarkdownEdition", () => {
  const nodes = [
    node("README.md", "Acme API", "- [client](client.md)\n"),
    node(
      "client.md",
      "client",
      '| <a id="property-apikey"></a> `apiKey` | [`Money`](money.md#money) |\n\n' +
        "See [BillingClient](#billingclient) and [gone](gone.md#x).\n\n![Flow](_media/flow.png)\n" +
        "![Missing](_media/missing.png)\n",
    ),
    node("money.md", "money", "# not the title\n"),
  ];
  const assets = new Map([["_media/flow.png", asset("_media/flow.png", "png")]]);

  it("keeps anchors, fragments and relative links, and puts the title back as an H1", () => {
    const { files } = renderMarkdownEdition(nodes, assets);
    const client = text(files.find((f) => f.path === "client.md"));
    expect(client).toBe(
      "# client\n\n" +
        '| <a id="property-apikey"></a> `apiKey` | [`Money`](money.md#money) |\n\n' +
        "See [BillingClient](#billingclient) and [gone](gone.md#x).\n\n![Flow](_media/flow.png)\n" +
        "![Missing](_media/missing.png)\n",
    );
    expect(text(files.find((f) => f.path === "README.md"))).toBe(
      "# Acme API\n\n- [client](client.md)\n",
    );
  });

  it("copies embedded images and reports dead links and missing images", () => {
    const edition = renderMarkdownEdition(nodes, assets);
    expect(edition.files.map((f) => [f.path, f.kind])).toEqual([
      ["README.md", "page"],
      ["client.md", "page"],
      ["money.md", "page"],
      ["_media/flow.png", "asset"],
    ]);
    expect(edition.unresolvedLinks).toEqual({ "client.md": ["gone.md"] });
    expect(edition.missingImages).toEqual({ "client.md": ["_media/missing.png"] });
  });

  it("applies the transforms it is given, and puts a header first", () => {
    const { files } = renderMarkdownEdition(nodes, assets, {
      transforms: [(md) => md.replaceAll("Money", "Cash")],
      header: (n) => `<!-- generated from ${n.path} -->`,
    });
    expect(text(files[1])).toMatch(/^<!-- generated from client\.md -->\n\n# client\n\n.*Cash/s);
  });

  it("escapes Markdown in titles", () => {
    const { files } = renderMarkdownEdition([node("a.md", "Box<T> *x*", "")], new Map());
    expect(text(files[0])).toBe("# Box\\<T\\> \\*x\\*\n\n");
  });
});

describe("planFiles", () => {
  const enc = (s: string) => new TextEncoder().encode(s);
  const file = (path: string, body: string): OutputFile => ({
    path,
    kind: "page",
    data: enc(body),
  });

  it("creates, updates, deletes owned files only, and keeps unchanged ones", () => {
    const p = planFiles([file("a.md", "A"), file("b.md", "B2"), file("c.md", "C")], {
      owned: ["a.md", "b.md", "old.md", "gone.md"],
      existing: new Map([
        ["a.md", enc("A")],
        ["b.md", enc("B1")],
        ["old.md", enc("x")],
        ["mine.md", enc("hand-written")],
      ]),
    });
    expect(p.actions).toEqual([
      { kind: "update", path: "b.md" },
      { kind: "create", path: "c.md" },
      { kind: "delete", path: "old.md" },
      { kind: "unchanged", path: "a.md" },
    ]);
    expect(p.counts).toEqual({ create: 1, update: 1, delete: 1, unchanged: 1 });
    expect(p.owned).toEqual(["a.md", "b.md", "c.md"]);
  });

  it("flags replacing a file Linopress didn't write", () => {
    const p = planFiles([file("README.md", "new")], {
      owned: [],
      existing: new Map([["README.md", enc("old")]]),
    });
    expect(p.actions).toEqual([{ kind: "update", path: "README.md", adopted: true }]);
    expect(formatFilePlan(p)).toContain("not written by Linopress");
  });
});

describe("applyFiles", () => {
  let out: string;
  beforeEach(async () => {
    out = await mkdtemp(join(tmpdir(), "linopress-md-"));
  });
  afterEach(() => rm(out, { recursive: true, force: true }));

  const enc = (s: string) => new TextEncoder().encode(s);
  async function sync(files: OutputFile[], force = false) {
    const state = await readOutputState(out, files);
    const p = planFiles(files, state);
    const events: string[] = [];
    await applyFiles({
      out,
      files,
      plan: p,
      owned: state.owned,
      force,
      onEvent: (e) => events.push(`${e.kind} ${e.path}`),
    });
    return { plan: p, events };
  }
  const page = (path: string, body: string): OutputFile => ({
    path,
    kind: "page",
    data: enc(body),
  });

  it("writes, then is a no-op, then deletes removed pages and their empty folders", async () => {
    await mkdir(join(out, ".vitepress"));
    await writeFile(join(out, ".vitepress", "config.ts"), "export default {}");
    await writeFile(join(out, "guide.md"), "hand-written");

    const first = await sync([page("README.md", "r"), page("internal/retry.md", "x")]);
    expect(first.events).toEqual(["created README.md", "created internal/retry.md"]);
    expect(await readFile(join(out, "internal", "retry.md"), "utf8")).toBe("x");
    expect(JSON.parse(await readFile(join(out, RECORD_FILE), "utf8")).files).toEqual([
      "README.md",
      "internal/retry.md",
    ]);

    const second = await sync([page("README.md", "r"), page("internal/retry.md", "x")]);
    expect(isEmptyFilePlan(second.plan)).toBe(true);
    expect(second.events).toEqual([]);

    const third = await sync([page("README.md", "r2")]);
    expect(third.events).toEqual(["updated README.md", "deleted internal/retry.md"]);
    expect((await readdir(out)).sort()).toEqual([
      ".linopress.json",
      ".vitepress",
      "README.md",
      "guide.md",
    ]);
    expect(await readFile(join(out, "guide.md"), "utf8")).toBe("hand-written");
  });

  it("puts back a generated file that was edited by hand", async () => {
    await sync([page("a.md", "generated")]);
    await writeFile(join(out, "a.md"), "edited");
    const { events } = await sync([page("a.md", "generated")]);
    expect(events).toEqual(["updated a.md"]);
    expect(await readFile(join(out, "a.md"), "utf8")).toBe("generated");
  });

  it("won't replace a file it didn't write unless forced, then owns it", async () => {
    await writeFile(join(out, "README.md"), "hand-written");
    await expect(sync([page("README.md", "r")])).rejects.toThrow(/didn't write: README\.md/);
    expect(await readFile(join(out, "README.md"), "utf8")).toBe("hand-written");
    await expect(readdir(out)).resolves.toEqual(["README.md"]);

    const { events } = await sync([page("README.md", "r")], true);
    expect(events).toEqual(["updated README.md"]);
    expect(JSON.parse(await readFile(join(out, RECORD_FILE), "utf8")).files).toEqual(["README.md"]);
  });

  it("refuses a record that points outside the folder", async () => {
    await writeFile(join(out, RECORD_FILE), JSON.stringify({ files: ["../outside.md"] }));
    await expect(readOutputState(out, [])).rejects.toThrow(/Refusing/);
    expect(() => outputPath(out, RECORD_FILE)).toThrow(/Refusing/);
  });
});
