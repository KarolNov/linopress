import { posix } from "node:path";
import type { DocNode, LayoutMode, Page } from "./model.ts";

export interface LayoutOptions {
  readonly mode: LayoutMode;
  /** Title of the index doc, and the title prefix in flat mode. */
  readonly rootTitle: string;
  /** Path of the index page. Defaults to `README.md` (TypeDoc's entry page). */
  readonly indexPath?: string;
  /** Separator between the root title and page titles in flat mode. Defaults to ` · `. */
  readonly separator?: string;
}

/** Placeholder index body used when the source has no index page. */
function synthesizeIndex(path: string, pages: readonly Page[]): Page {
  const dir = posix.dirname(path);
  // Links resolve relative to the index's own directory, and must be URL-encoded to parse.
  const href = (target: string) =>
    encodeURI(posix.relative(dir, target)).replace(
      /[()]/g,
      (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
    );
  const items = pages.map((p) => `- [${p.title}](${href(p.path)})`).join("\n");
  return { path, title: "Index", content: items ? `${items}\n` : "_No pages._\n" };
}

/**
 * Places pages in the target's tree.
 *
 * - **nested** (default): the index doc is the root; every other page is its child.
 * - **flat**: every doc is top-level; titles get a `rootTitle · ` prefix so they group together.
 *
 * Order is deterministic: the index first, then pages by path.
 */
export function layoutPages(pages: readonly Page[], options: LayoutOptions): DocNode[] {
  const indexPath = options.indexPath ?? "README.md";
  const separator = options.separator ?? " · ";

  const seen = new Set<string>();
  for (const page of pages) {
    if (seen.has(page.path)) throw new Error(`Duplicate page path "${page.path}"`);
    seen.add(page.path);
  }

  const children = pages
    .filter((p) => p.path !== indexPath)
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const index = pages.find((p) => p.path === indexPath) ?? synthesizeIndex(indexPath, children);

  const root: DocNode = {
    path: index.path,
    title: options.rootTitle,
    content: index.content,
    parentPath: null,
    sortOrder: 0,
    ...(index.sources && { sources: index.sources }),
  };

  return [
    root,
    ...children.map((page, i): DocNode => {
      const sortOrder = i + 1;
      return options.mode === "nested"
        ? {
            path: page.path,
            title: page.title,
            content: page.content,
            parentPath: index.path,
            sortOrder,
            ...(page.sources && { sources: page.sources }),
          }
        : {
            path: page.path,
            title: `${options.rootTitle}${separator}${page.title}`,
            content: page.content,
            parentPath: null,
            sortOrder,
            ...(page.sources && { sources: page.sources }),
          };
    }),
  ];
}
