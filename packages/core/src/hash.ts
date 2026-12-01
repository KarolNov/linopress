import { createHash } from "node:crypto";

/**
 * Normalizes Markdown so that cosmetic differences (CRLF checkouts, trailing spaces,
 * trailing blank lines) don't count as content changes.
 */
export function normalizeMarkdown(markdown: string): string {
  return `${markdown
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.trimEnd())
    .join("\n")
    .trim()}\n`;
}

/**
 * Short, stable hash of a document body. Title and position are tracked separately in the
 * manifest, so a rename shows up as a title change, not a content change.
 */
export function contentHash(body: string): string {
  return createHash("sha256").update(normalizeMarkdown(body)).digest("hex").slice(0, 16);
}
