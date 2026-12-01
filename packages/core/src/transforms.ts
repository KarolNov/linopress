import { mapProse } from "./prose.ts";

/**
 * A pure Markdown → Markdown step applied to every page before hashing and push. Which ones run is
 * the target's choice: Linear needs anchors and in-page links removed (`linearTransforms` in
 * `@linopress/linear`), while a Markdown docs site keeps both.
 */
export type MarkdownTransform = (markdown: string) => string;

/**
 * Removes empty HTML anchors (`<a id="property-apikey"></a>`) and the space after them.
 * TypeDoc puts them in table cells; Linear shows them as literal text.
 */
export const stripHtmlAnchors: MarkdownTransform = (markdown) =>
  mapProse(markdown, (line) => line.replace(/<a\s+(?:id|name)="[^"]*"\s*><\/a>[ \t]*/gi, ""));

/**
 * Turns in-page links `[text](#fragment)` into their plain text (inline code in the text is kept).
 * Linear heading ids are UUIDs, so `#slug` targets don't exist and the links would be dead.
 */
export const unlinkInPageLinks: MarkdownTransform = (markdown) =>
  mapProse(markdown, (line) => line.replace(/(?<!!)\[([^\]]*)\]\(#[^)\s]*\)/g, "$1"));

/**
 * The clean-up `plan`, `apply` and `renderDoc` use when given no `transforms`: the Linear one, since
 * those sync to a `DocumentTarget`. Pass `[]` for none.
 * @deprecated Import `linearTransforms` from `@linopress/linear` (`linopress-cli/linear`).
 */
export const defaultTransforms: readonly MarkdownTransform[] = [
  stripHtmlAnchors,
  unlinkInPageLinks,
];

/** Runs `transforms` left to right. */
export function applyTransforms(
  markdown: string,
  transforms: readonly MarkdownTransform[],
): string {
  return transforms.reduce((md, transform) => transform(md), markdown);
}
