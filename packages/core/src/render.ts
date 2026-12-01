import { contentHash } from "./hash.ts";
import { rewriteLinks } from "./links.ts";
import type { DocNode } from "./model.ts";

export interface RenderOptions {
  /** URL of the doc for an edition-relative path, if one exists (or is about to). */
  readonly urlFor: (path: string) => string | undefined;
  /**
   * Appended to every body, e.g. "generated from commit abc123, don't edit here".
   * The footer is **not** part of the hash, so a new commit sha alone doesn't re-push every doc.
   */
  readonly footer?: (node: DocNode) => string;
}

export interface RenderedDoc {
  readonly content: string;
  readonly hash: string;
  readonly unresolvedLinks: readonly string[];
}

/** Produces the final body for a doc: links rewritten, footer appended, hash computed. */
export function renderDoc(node: DocNode, options: RenderOptions): RenderedDoc {
  const { content: body, unresolved } = rewriteLinks(node.content, node.path, options.urlFor);
  const footer = options.footer?.(node) ?? "";
  return {
    content: footer ? `${body.trimEnd()}\n\n${footer}` : body,
    hash: contentHash(body),
    unresolvedLinks: unresolved,
  };
}
