import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { findImages } from "@linopress/core";
import { afterAll, describe, expect, it } from "vitest";
import { generateMarkdown } from "./generate.ts";
import { readMarkdownPages, splitTitle } from "./pages.ts";

const temps: string[] = [];
afterAll(() => Promise.all(temps.map((d) => rm(d, { recursive: true, force: true }))));

describe("splitTitle", () => {
  it("removes the leading H1 and returns it as the title", () => {
    expect(splitTitle("# client\n\n## Classes\n")).toEqual({
      title: "client",
      content: "## Classes\n",
    });
  });

  it("unescapes Markdown escapes in the title", () => {
    expect(splitTitle("# Promise\\<T\\>\nx")).toEqual({ title: "Promise<T>", content: "x" });
  });

  it("keeps a trailing # that is part of the title, strips a closing sequence", () => {
    expect(splitTitle("# C#\n\nbody")).toEqual({ title: "C#", content: "body" });
    expect(splitTitle("# Title ##\nbody")).toEqual({ title: "Title", content: "body" });
  });

  it("splits an H1 at end of file", () => {
    expect(splitTitle("# Overview")).toEqual({ title: "Overview", content: "" });
  });

  it("leaves pages without an H1 alone", () => {
    expect(splitTitle("## Modules\r\n")).toEqual({ title: null, content: "## Modules\n" });
  });
});

describe("readMarkdownPages", () => {
  it("reads nested folders with POSIX paths, sorted, ignoring non-Markdown files", async () => {
    const dir = await mkdtemp(join(tmpdir(), "linopress-test-"));
    temps.push(dir);
    await mkdir(join(dir, "internal"));
    await writeFile(join(dir, "README.md"), "## Modules\n");
    await writeFile(join(dir, "internal", "retry.md"), "# internal/retry\n\nbody\n");
    await writeFile(join(dir, "notes.txt"), "skip");
    expect(await readMarkdownPages(dir)).toEqual([
      { path: "README.md", title: "README", content: "## Modules\n" },
      { path: "internal/retry.md", title: "internal/retry", content: "body\n" },
    ]);
  });
});

describe("generateMarkdown (example)", () => {
  const options = (edition: string) =>
    fileURLToPath(new URL(`../../../example/typedoc.${edition}.json`, import.meta.url));

  it("produces one page per module, with @internal only in the internal edition", async () => {
    const internal = await generateMarkdown({ options: options("internal") });
    temps.push(internal.out);
    const pub = await generateMarkdown({ options: options("public") });
    temps.push(pub.out);

    expect(internal.pages.map((p) => p.path)).toEqual([
      "README.md",
      "acme-billing.md",
      "client.md",
      "internal/retry.md",
      "money.md",
    ]);
    expect(pub.pages.map((p) => p.path)).not.toContain("internal/retry.md");
    expect(internal.pages.find((p) => p.path === "client.md")?.content).not.toMatch(/^# /);
  });

  it("records each module page's source file, even with disableSources", async () => {
    const { out, pages } = await generateMarkdown({ options: options("internal") });
    temps.push(out);
    const src = fileURLToPath(new URL("../../../example/src/", import.meta.url));
    const sources = Object.fromEntries(pages.map((p) => [p.path, p.sources]));
    expect(sources).toEqual({
      "README.md": undefined,
      "acme-billing.md": [join(src, "index.ts")],
      "client.md": [join(src, "client.ts")],
      "internal/retry.md": [join(src, "internal", "retry.ts")],
      "money.md": [join(src, "money.ts")],
    });
  });

  it("copies images from doc comments to _media/, referenced relatively", async () => {
    const { out, pages } = await generateMarkdown({ options: options("internal") });
    temps.push(out);
    const client = pages.find((p) => p.path === "client.md");
    expect(findImages(client?.content ?? "", "client.md")).toEqual([
      "_media/invoice-lifecycle.png",
    ]);
    const copied = await readFile(join(out, "_media", "invoice-lifecycle.png"));
    const original = await readFile(
      new URL("../../../example/media/invoice-lifecycle.png", import.meta.url),
    );
    expect(copied.equals(original)).toBe(true);
  });
});
