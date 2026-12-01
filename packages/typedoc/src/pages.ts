import { readdir, readFile } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import type { Page } from "@linopress/core";

// A closing `#` run only counts after whitespace (CommonMark), so `# C#` keeps its `#`.
const H1 = /^\s*#[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*(?:\n+|$)/;

/**
 * Splits a leading `# Title` off a Markdown page. Linear shows the doc title separately, so
 * keeping TypeDoc's H1 would duplicate it.
 */
export function splitTitle(markdown: string): { title: string | null; content: string } {
  const normalized = markdown.replace(/\r\n?/g, "\n");
  const match = H1.exec(normalized);
  if (!match?.[1]) return { title: null, content: normalized };
  return { title: match[1].replace(/\\(.)/g, "$1"), content: normalized.slice(match[0].length) };
}

async function walk(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await walk(full)));
    else if (entry.isFile() && entry.name.endsWith(".md")) out.push(full);
  }
  return out;
}

/**
 * Reads a folder of Markdown (e.g. typedoc-plugin-markdown output) as pages.
 * Titles come from each page's H1, falling back to the file path without `.md`.
 */
export async function readMarkdownPages(dir: string): Promise<Page[]> {
  const files = await walk(dir);
  const pages = await Promise.all(
    files.map(async (file): Promise<Page> => {
      const path = relative(dir, file).split(sep).join("/");
      const { title, content } = splitTitle(await readFile(file, "utf8"));
      return { path, title: title ?? path.replace(/\.md$/, ""), content };
    }),
  );
  return pages.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}
