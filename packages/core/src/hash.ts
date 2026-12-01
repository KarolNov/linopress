import { createHash } from "node:crypto";

/**
 * Normalizes Markdown so that cosmetic differences (CRLF checkouts, trailing blank lines)
 * don't count as content changes. Leading indentation and trailing spaces inside the document
 * are kept: they can be meaningful (indented code, two-space hard line breaks).
 */
export function normalizeMarkdown(markdown: string): string {
  return `${markdown.replace(/\r\n?/g, "\n").replace(/\s+$/, "")}\n`;
}

/**
 * Short, stable hash of a document body. Title and position are tracked separately in the
 * manifest, so a rename shows up as a title change, not a content change.
 */
export function contentHash(body: string): string {
  return createHash("sha256").update(normalizeMarkdown(body)).digest("hex").slice(0, 16);
}
