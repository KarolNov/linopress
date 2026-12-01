const FENCE = /^\s{0,3}(`{3,}|~{3,})/;
const INLINE_CODE = /(`+)(?:(?!\1)[\s\S])*?\1/g;
// Private-use code points can't appear in TypeDoc output and contain no Markdown syntax.
const MASK_OPEN = "";
const MASK_CLOSE = "";
const MASKED = new RegExp(`${MASK_OPEN}(\\d+)${MASK_CLOSE}`, "g");

/**
 * Applies `fn` to the prose of a Markdown document, line by line. Fenced code blocks are skipped,
 * and inline code spans are masked with opaque tokens. That way a transform can still match
 * across them (e.g. a link whose text is `` `Money` ``) but can't change what's inside.
 */
export function mapProse(markdown: string, fn: (line: string) => string): string {
  let fence: string | null = null;
  return markdown
    .split("\n")
    .map((line) => {
      const opener = FENCE.exec(line)?.[1];
      if (fence !== null) {
        if (opener && opener[0] === fence[0] && opener.length >= fence.length) fence = null;
        return line;
      }
      if (opener) {
        fence = opener;
        return line;
      }
      const spans: string[] = [];
      const masked = line.replace(INLINE_CODE, (span) => {
        spans.push(span);
        return `${MASK_OPEN}${spans.length - 1}${MASK_CLOSE}`;
      });
      return fn(masked).replace(MASKED, (_, i: string) => spans[Number(i)] ?? "");
    })
    .join("\n");
}
