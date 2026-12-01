import { rewriteImages } from "./assets.ts";
import { contentHash } from "./hash.ts";
import { rewriteLinks } from "./links.ts";
import type { DocNode } from "./model.ts";
import { applyTransforms, defaultTransforms, type MarkdownTransform } from "./transforms.ts";

export interface RenderOptions {
  /** URL of the doc for an edition-relative path, if one exists (or is about to). */
  readonly urlFor: (path: string) => string | undefined;
  /**
   * URL of an uploaded image for an edition-relative path; `undefined` when the file is missing.
   * When omitted, images are left as written.
   */
  readonly assetUrlFor?: (path: string) => string | undefined;
  /**
   * Appended to every body, e.g. "generated from commit abc123, don't edit here".
   * The footer is **not** part of the hash, so a new commit sha alone doesn't re-push every doc.
   */
  readonly footer?: (node: DocNode) => string;
  /**
   * Markdown clean-up applied before link rewriting. Defaults to Linear's (`defaultTransforms`);
   * pass `[]` for none.
   */
  readonly transforms?: readonly MarkdownTransform[];
}

export interface RenderedDoc {
  readonly content: string;
  readonly hash: string;
  readonly unresolvedLinks: readonly string[];
  /** Local images the page embeds that don't exist. */
  readonly missingImages: readonly string[];
}

/**
 * Produces the final body for a doc: transforms applied, links and images rewritten, footer appended.
 *
 * The hash is computed here, over exactly the body we send. Never hash or diff the content a target
 * returns: Linear's `document.content` is a lossy re-serialization (it unescapes `\|` in table
 * cells and shortens `| ------ |` separators), so it would never match. Image URLs are part of the
 * body, and a changed image gets a new URL, so it counts as a content change.
 */
export function renderDoc(node: DocNode, options: RenderOptions): RenderedDoc {
  const transformed = applyTransforms(node.content, options.transforms ?? defaultTransforms);
  const links = rewriteLinks(transformed, node.path, options.urlFor);
  const images = options.assetUrlFor
    ? rewriteImages(links.content, node.path, options.assetUrlFor)
    : { content: links.content, missing: [] };
  const body = images.content;
  const footer = options.footer?.(node) ?? "";
  return {
    content: footer ? `${body.trimEnd()}\n\n${footer}` : body,
    hash: contentHash(body),
    unresolvedLinks: links.unresolved,
    missingImages: images.missing,
  };
}
