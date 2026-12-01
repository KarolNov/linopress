import { posix } from "node:path";
import { mapProse } from "./prose.ts";

export interface RewriteResult {
  readonly content: string;
  /** Edition-relative paths that were linked but could not be resolved to a URL. */
  readonly unresolved: readonly string[];
}

export interface RewriteOptions {
  /**
   * Keep `#fragment`s on rewritten links. Defaults to `false`, because Linear ignores fragments
   * on document URLs (its heading ids are UUIDs, not TypeDoc slugs).
   */
  readonly keepFragments?: boolean;
}

const LINK = /\]\((?<target>[^)\s#]+\.md)(?<anchor>#[^)\s]*)?(?<title>\s+"[^"]*")?\)/g;
const SCHEME = /^[a-z][a-z0-9+.-]*:/i;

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
 * Rewrites relative `.md` links (`[x](./money.md#anchor)`) to target URLs, dropping the fragment
 * unless `keepFragments` is set. Links in code are left untouched, as are links that `urlFor`
 * can't resolve (they are reported in `unresolved`).
 */
export function rewriteLinks(
  markdown: string,
  fromPath: string,
  urlFor: (path: string) => string | undefined,
  options: RewriteOptions = {},
): RewriteResult {
  const unresolved = new Set<string>();
  const content = mapProse(markdown, (line) =>
    line.replace(LINK, (match, target: string, anchor = "", title = "") => {
      const path = resolveLinkPath(fromPath, target);
      if (path === null) return match;
      const url = urlFor(path);
      if (url === undefined) {
        unresolved.add(path);
        return match;
      }
      return `](${url}${options.keepFragments ? anchor : ""}${title})`;
    }),
  );
  return { content, unresolved: [...unresolved].sort() };
}
