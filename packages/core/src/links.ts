import { posix } from "node:path";

export interface RewriteResult {
  readonly content: string;
  /** Edition-relative paths that were linked but could not be resolved to a URL. */
  readonly unresolved: readonly string[];
}

const LINK = /\]\((?<target>[^)\s#]+\.md)(?<anchor>#[^)\s]*)?(?<title>\s+"[^"]*")?\)/g;
const SCHEME = /^[a-z][a-z0-9+.-]*:/i;
const FENCE = /^\s{0,3}(`{3,}|~{3,})/;

/**
 * Resolves a relative link `target` written in `fromPath` to an edition-relative path.
 * Returns `null` for absolute URLs, root-relative paths and paths escaping the edition.
 */
export function resolveLinkPath(fromPath: string, target: string): string | null {
  if (SCHEME.test(target) || target.startsWith("/")) return null;
  let decoded = target;
  try {
    decoded = decodeURI(target);
  } catch {
    // keep as written
  }
  const resolved = posix.normalize(posix.join(posix.dirname(fromPath), decoded));
  return resolved.startsWith("../") || resolved === ".." ? null : resolved;
}

/**
 * Rewrites relative `.md` links (`[x](./money.md#anchor)`) to target URLs, keeping anchors.
 * Links inside fenced code blocks and inline code spans are left untouched, as are links
 * that `urlFor` can't resolve (they are reported in `unresolved`).
 */
export function rewriteLinks(
  markdown: string,
  fromPath: string,
  urlFor: (path: string) => string | undefined,
): RewriteResult {
  const unresolved = new Set<string>();
  let fence: string | null = null;

  const rewriteProse = (text: string): string =>
    text.replace(LINK, (match, target: string, anchor = "", title = "") => {
      const path = resolveLinkPath(fromPath, target);
      if (path === null) return match;
      const url = urlFor(path);
      if (url === undefined) {
        unresolved.add(path);
        return match;
      }
      return `](${url}${anchor}${title})`;
    });

  const lines = markdown.split("\n").map((line) => {
    const opener = FENCE.exec(line)?.[1];
    if (fence !== null) {
      if (opener && opener[0] === fence[0] && opener.length >= fence.length) fence = null;
      return line;
    }
    if (opener) {
      fence = opener;
      return line;
    }
    // Split on inline code spans; odd segments are code.
    return line
      .split(/(`+[^`]*`+)/)
      .map((segment, i) => (i % 2 === 1 ? segment : rewriteProse(segment)))
      .join("");
  });

  return { content: lines.join("\n"), unresolved: [...unresolved].sort() };
}
