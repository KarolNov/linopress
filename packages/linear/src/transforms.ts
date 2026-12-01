import { type MarkdownTransform, stripHtmlAnchors, unlinkInPageLinks } from "@linopress/core";

/**
 * The Markdown clean-up Linear needs (see docs/spike-findings.md, "Rendering"): Linear shows
 * `<a id>` anchors as literal text, and its heading ids are UUIDs, so `#slug` links are dead.
 * Pass these to `plan` / `apply` when the target is a `LinearTarget`.
 */
export const linearTransforms: readonly MarkdownTransform[] = [stripHtmlAnchors, unlinkInPageLinks];
