import { contentHash } from "./hash.ts";
import { rewriteLinks } from "./links.ts";
import type { DocNode } from "./model.ts";
import { applyTransforms, defaultTransforms, type MarkdownTransform } from "./transforms.ts";

export interface RenderOptions {
  /** URL of the doc for an edition-relative path, if one exists (or is about to). */
  readonly urlFor: (path: string) => string | undefined;
  /**
   * Appended to every body, e.g. "generated from commit abc123, don't edit here".
   * The footer is **not** part of the hash, so a new commit sha alone doesn't re-push every doc.
   */
  readonly footer?: (node: DocNode) => string;
  /** Markdown clean-up applied before link rewriting. Defaults to `defaultTransforms`. */
  readonly transforms?: readonly MarkdownTransform[];
}

export interface RenderedDoc {
  readonly content: string;
  readonly hash: string;
  readonly unresolvedLinks: readonly string[];
}

/**
 * Produces the final body for a doc: transforms applied, links rewritten, footer appended.
 *
 * The hash is computed here, over exactly the body we send. Never hash or diff the content a target
 * returns: Linear's `document.content` is a lossy re-serialization (it unescapes `\|` in table
 * cells and shortens `| ------ |` separators), so it would never match.
 */
export function renderDoc(node: DocNode, options: RenderOptions): RenderedDoc {
  const transformed = applyTransforms(node.content, options.transforms ?? defaultTransforms);
  const { content: body, unresolved } = rewriteLinks(transformed, node.path, options.urlFor);
  const footer = options.footer?.(node) ?? "";
  return {
    content: footer ? `${body.trimEnd()}\n\n${footer}` : body,
    hash: contentHash(body),
    unresolvedLinks: unresolved,
  };
}
