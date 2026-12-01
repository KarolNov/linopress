import { createHash } from "node:crypto";
import { posix } from "node:path";
import { resolveLinkPath } from "./links.ts";
import { mapProse } from "./prose.ts";

/** A local file a page embeds (an image), read and hashed so it can be uploaded once. */
export interface Asset {
  /** Edition-relative POSIX path, e.g. `_media/diagram.png`. */
  readonly path: string;
  /** Hash of the file's bytes. Unchanged bytes are never uploaded again. */
  readonly hash: string;
  readonly contentType: string;
  readonly data: Uint8Array;
}

/** What Linopress knows about an uploaded asset: the bytes it uploaded (hash) and where they live. */
export interface AssetEntry {
  readonly hash: string;
  readonly url: string;
}

/** Uploaded assets for one container, keyed by edition-relative asset path. */
export type AssetEntries = Record<string, AssetEntry>;

/** Reads an edition-relative file; resolves `undefined` when it doesn't exist. */
export type ReadAsset = (path: string) => Promise<Uint8Array | undefined>;

// Alt/link text: anything but brackets, escapes, or one level of nested `[…]`.
const TEXT = String.raw`(?:[^\[\]\\\n]|\\.|\[(?:[^\[\]\\\n]|\\.)*\])*`;
// Destination: `<…>` (may hold spaces), or a run without spaces where parens are escaped or
// balanced (one level), as CommonMark allows: `diagram_(v2).png`.
const DEST = String.raw`<[^>\n]*>|(?:[^()\s\\]|\\.|\((?:[^()\s\\]|\\.)*\))+`;
const TITLE = String.raw`[ \t]+(?:"[^"]*"|'[^']*')`;
// `![alt](dest "title")` and, without the `!`, `[text](dest "title")`.
const IMAGE_OR_LINK = new RegExp(
  String.raw`(?<bang>!?)\[(?<text>${TEXT})\]\([ \t]*(?<dest>${DEST})(?<title>${TITLE})?[ \t]*\)`,
  "g",
);
// TypeDoc keeps HTML images from doc comments as written, and copies their files to `_media/`.
const IMG_TAG = /<img\b[^>]*>/gi;
const IMG_ATTR =
  /(?<pre>\s(?<name>src|srcset)\s*=\s*)(?:"(?<dq>[^"]*)"|'(?<sq>[^']*)'|(?<uq>[^\s"'=<>`]+))/gi;

const CONTENT_TYPES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".svg": "image/svg+xml",
  ".bmp": "image/bmp",
  ".ico": "image/x-icon",
  ".pdf": "application/pdf",
  ".txt": "text/plain",
  ".csv": "text/csv",
  ".json": "application/json",
  ".zip": "application/zip",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
};

/** MIME type from the file extension; `application/octet-stream` when unknown. */
export function contentTypeFor(path: string): string {
  return CONTENT_TYPES[posix.extname(path).toLowerCase()] ?? "application/octet-stream";
}

/** Short, stable hash of an asset's bytes. */
export function assetHash(data: Uint8Array): string {
  return createHash("sha256").update(data).digest("hex").slice(0, 16);
}

/** URL used in dry runs for an asset that isn't uploaded yet (differs per content). */
export const pendingAssetUrl = (asset: Pick<Asset, "path" | "hash">): string =>
  `linopress://pending-asset/${asset.hash}/${posix.basename(asset.path)}`;

/** Edition-relative path of a destination, or `null` for URLs and paths outside the edition. */
function assetPath(fromPath: string, dest: string): string | null {
  const raw = dest.startsWith("<") ? dest.slice(1, -1) : dest.replace(/\\(.)/g, "$1");
  // Fragments and queries don't name a different file.
  const target = raw.replace(/[?#].*$/, "");
  if (!target) return null;
  return resolveLinkPath(fromPath, target);
}

/**
 * A plain link is an asset when it points at a local file that isn't a page: it has an extension
 * other than `.md`. (`.md` links are the doc links `rewriteLinks` handles.)
 */
function isFileLink(path: string): boolean {
  const ext = posix.extname(path).toLowerCase();
  return ext !== "" && ext !== ".md";
}

/** `srcset` is `url [descriptor], url [descriptor], …`; maps each url. */
function mapSrcset(value: string, fn: (url: string) => string): string {
  return value
    .split(",")
    .map((candidate) =>
      candidate.replace(/^(\s*)(\S+)/, (_m, space: string, url: string) => space + fn(url)),
    )
    .join(",");
}

/**
 * Visits every local file a line of prose embeds or links to: Markdown images, `<img src/srcset>`,
 * and plain links to non-page files (`[spec](_media/spec.pdf)`). `visit` gets the edition-relative
 * path and returns the URL to put there, or `undefined` to leave it as written.
 */
function mapAssetRefs(
  line: string,
  fromPath: string,
  visit: (path: string) => string | undefined,
): string {
  const replaced = line.replace(
    IMAGE_OR_LINK,
    (match, bang: string, text: string, dest: string, title = "") => {
      // The text may hold an image itself: `[![alt](x.png)](https://…)`.
      const inner = bang ? text : mapAssetRefs(text, fromPath, visit);
      const path = assetPath(fromPath, dest);
      const url = path === null || (!bang && !isFileLink(path)) ? undefined : visit(path);
      if (url === undefined && inner === text) return match;
      return `${bang}[${inner}](${url ?? dest}${title})`;
    },
  );
  return replaced.replace(IMG_TAG, (tag) =>
    tag.replace(
      IMG_ATTR,
      (match, pre: string, name: string, dq?: string, sq?: string, uq?: string) => {
        const value = dq ?? sq ?? uq ?? "";
        const one = (url: string) => {
          const path = assetPath(fromPath, url.replaceAll("&amp;", "&"));
          return (path !== null && visit(path)) || url;
        };
        const next = name.toLowerCase() === "srcset" ? mapSrcset(value, one) : one(value);
        if (next === value) return match;
        const quote = sq !== undefined ? "'" : '"';
        return `${pre}${quote}${next}${quote}`;
      },
    ),
  );
}

/**
 * Edition-relative paths of the local files `markdown` embeds or links to (`![alt](./diagram.png)`,
 * `<img src="_media/flow.png">`, `[spec](_media/spec.pdf)`), in order of first use. Code, absolute
 * URLs, paths outside the edition and links to pages are ignored.
 */
export function findImages(markdown: string, fromPath: string): string[] {
  const found = new Set<string>();
  mapProse(markdown, (line) =>
    mapAssetRefs(line, fromPath, (path) => {
      found.add(path);
      return undefined;
    }),
  );
  return [...found];
}

export interface ImageRewriteResult {
  readonly content: string;
  /** Edition-relative file paths that `urlFor` couldn't resolve (left as written). */
  readonly missing: readonly string[];
}

/**
 * Points local images (and file links) at their uploaded URLs. Code is left untouched, as are
 * files `urlFor` can't resolve (reported in `missing`).
 */
export function rewriteImages(
  markdown: string,
  fromPath: string,
  urlFor: (path: string) => string | undefined,
): ImageRewriteResult {
  const missing = new Set<string>();
  const content = mapProse(markdown, (line) =>
    mapAssetRefs(line, fromPath, (path) => {
      const url = urlFor(path);
      if (url === undefined) missing.add(path);
      return url;
    }),
  );
  return { content, missing: [...missing].sort() };
}

export interface CollectedAssets {
  /** Every image that exists, keyed by edition-relative path. */
  readonly assets: ReadonlyMap<string, Asset>;
  /** Image paths that were referenced but couldn't be read. */
  readonly missing: readonly string[];
}

/** Finds the images `pages` (or doc nodes) embed and reads them through `read`. */
export async function collectAssets(
  pages: readonly { readonly path: string; readonly content: string }[],
  read: ReadAsset,
): Promise<CollectedAssets> {
  const paths = new Set(pages.flatMap((p) => findImages(p.content, p.path)));
  const assets = new Map<string, Asset>();
  const missing: string[] = [];
  for (const path of [...paths].sort()) {
    const data = await read(path);
    if (data === undefined) {
      missing.push(path);
      continue;
    }
    assets.set(path, { path, hash: assetHash(data), contentType: contentTypeFor(path), data });
  }
  return { assets, missing };
}

/**
 * URL of an already-uploaded copy of `asset`: its own entry when the bytes are unchanged, otherwise
 * any entry with the same bytes (a moved or duplicated image).
 */
export function uploadedUrl(entries: AssetEntries, asset: Asset): string | undefined {
  const own = entries[asset.path];
  if (own?.hash === asset.hash) return own.url;
  return Object.values(entries).find((e) => e.hash === asset.hash)?.url;
}
