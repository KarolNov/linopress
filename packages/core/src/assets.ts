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

// `![alt](dest "title")`, where dest is `<…>` (may hold spaces) or a run without spaces/parens.
const IMAGE =
  /!\[(?<alt>[^\]]*)\]\([ \t]*(?<dest><[^>\n]*>|[^)\s]+)(?<title>[ \t]+(?:"[^"]*"|'[^']*'))?[ \t]*\)/g;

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

/** Edition-relative path of an image destination, or `null` for URLs and paths outside the edition. */
function imagePath(fromPath: string, dest: string): string | null {
  const raw = dest.startsWith("<") ? dest.slice(1, -1) : dest;
  // Fragments and queries don't name a different file.
  const target = raw.replace(/[?#].*$/, "");
  if (!target) return null;
  return resolveLinkPath(fromPath, target);
}

/**
 * Edition-relative paths of the local images `markdown` embeds (`![alt](./diagram.png)`), in order
 * of first use. Images in code, absolute URLs and paths outside the edition are ignored.
 */
export function findImages(markdown: string, fromPath: string): string[] {
  const found = new Set<string>();
  mapProse(markdown, (line) => {
    for (const match of line.matchAll(IMAGE)) {
      const path = imagePath(fromPath, match.groups?.["dest"] ?? "");
      if (path !== null) found.add(path);
    }
    return line;
  });
  return [...found];
}

export interface ImageRewriteResult {
  readonly content: string;
  /** Edition-relative image paths that `urlFor` couldn't resolve (left as written). */
  readonly missing: readonly string[];
}

/**
 * Points local images at their uploaded URLs. Images in code are left untouched, as are images
 * `urlFor` can't resolve (reported in `missing`).
 */
export function rewriteImages(
  markdown: string,
  fromPath: string,
  urlFor: (path: string) => string | undefined,
): ImageRewriteResult {
  const missing = new Set<string>();
  const content = mapProse(markdown, (line) =>
    line.replace(IMAGE, (match, alt: string, dest: string, title = "") => {
      const path = imagePath(fromPath, dest);
      if (path === null) return match;
      const url = urlFor(path);
      if (url === undefined) {
        missing.add(path);
        return match;
      }
      return `![${alt}](${url}${title})`;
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
