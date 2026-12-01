import {
  type Asset,
  applyTransforms,
  type DocNode,
  findImages,
  type MarkdownTransform,
  rewriteLinks,
} from "@linopress/core";

/**
 * Transforms for a Markdown docs site: none. TypeDoc's `<a id>` anchors and `#fragment` links work
 * on a normal site, so they are kept.
 */
export const markdownTransforms: readonly MarkdownTransform[] = [];

/** A file the edition writes: a page or an asset it embeds, at its edition-relative path. */
export interface OutputFile {
  readonly path: string;
  readonly kind: "page" | "asset";
  readonly data: Uint8Array;
}

export interface RenderMarkdownOptions {
  /** Defaults to `markdownTransforms` (none). */
  readonly transforms?: readonly MarkdownTransform[];
  /** Put at the top of every page, e.g. an HTML comment saying the file is generated. */
  readonly header?: (node: DocNode) => string;
}

export interface MarkdownEdition {
  /** Pages first (in layout order), then assets by path. */
  readonly files: readonly OutputFile[];
  /** page path → edition-relative `.md` link targets that aren't pages of this edition. */
  readonly unresolvedLinks: Readonly<Record<string, readonly string[]>>;
  /** page path → local images and files it references that don't exist. */
  readonly missingImages: Readonly<Record<string, readonly string[]>>;
}

const encoder = new TextEncoder();

/**
 * Renders an edition as files: each page gets its title back as an H1 (sources split it off for
 * Linear), links stay relative with their `#fragment`s, and every embedded image that exists is
 * copied to the same relative path, so references keep working.
 */
export function renderMarkdownEdition(
  nodes: readonly DocNode[],
  assets: ReadonlyMap<string, Asset>,
  options: RenderMarkdownOptions = {},
): MarkdownEdition {
  const paths = new Set(nodes.map((n) => n.path));
  const unresolvedLinks: Record<string, readonly string[]> = {};
  const missingImages: Record<string, readonly string[]> = {};
  const files: OutputFile[] = [];

  for (const node of nodes) {
    const body = applyTransforms(node.content, options.transforms ?? markdownTransforms);
    // Only to find dead links: the content keeps its relative links as written.
    const { unresolved } = rewriteLinks(body, node.path, (p) => (paths.has(p) ? p : undefined));
    if (unresolved.length > 0) unresolvedLinks[node.path] = unresolved;
    const missing = findImages(body, node.path).filter((p) => !assets.has(p));
    if (missing.length > 0) missingImages[node.path] = missing.sort();

    const header = options.header?.(node) ?? "";
    const title = `# ${escapeTitle(node.title)}\n\n`;
    const content = `${header ? `${header.trimEnd()}\n\n` : ""}${title}${body.trimStart()}`;
    files.push({ path: node.path, kind: "page", data: encoder.encode(withFinalNewline(content)) });
  }
  for (const asset of [...assets.values()].sort((a, b) => (a.path < b.path ? -1 : 1))) {
    if (paths.has(asset.path)) continue;
    files.push({ path: asset.path, kind: "asset", data: asset.data });
  }
  return { files, unresolvedLinks, missingImages };
}

/** Escapes what would make the title something other than plain heading text. */
function escapeTitle(title: string): string {
  return title.replace(/[\\`*_[\]<>]/g, "\\$&").replace(/\s+#+\s*$/, (m) => m.replace(/#/g, "\\#"));
}

function withFinalNewline(text: string): string {
  return text.endsWith("\n") ? text : `${text}\n`;
}
