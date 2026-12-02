import type { AssetEntries, AssetEntry } from "./assets.ts";

/**
 * What Linopress knows about a doc it created: identity, last-synced position and content hash.
 */
export interface ManifestEntry {
  readonly id: string;
  readonly url: string;
  readonly title: string;
  readonly parentPath: string | null;
  readonly sortOrder: number;
  /** Hash of the last content pushed; `null` right after creation (body is a placeholder). */
  readonly hash: string | null;
}

/** Entries for one container, keyed by page path. */
export type ManifestEntries = Record<string, ManifestEntry>;

export interface Manifest {
  readonly version: 1;
  /** Keyed by container key (`team:<id>` / `project:<id>`). */
  readonly containers: Record<string, ManifestEntries>;
  /** Uploaded images, keyed like `containers`, then by edition-relative asset path. */
  readonly assets: Record<string, AssetEntries>;
}

export function emptyManifest(): Manifest {
  return { version: 1, containers: {}, assets: {} };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseEntry(path: string, raw: unknown): ManifestEntry {
  if (!isRecord(raw) || typeof raw["id"] !== "string" || typeof raw["url"] !== "string") {
    throw new Error(`Manifest entry "${path}" needs string "id" and "url"`);
  }
  return {
    id: raw["id"],
    url: raw["url"],
    // Older (unversioned) entries lack these; empty values make the next sync re-assert them.
    title: typeof raw["title"] === "string" ? raw["title"] : "",
    parentPath: typeof raw["parentPath"] === "string" ? raw["parentPath"] : null,
    sortOrder: typeof raw["sortOrder"] === "number" ? raw["sortOrder"] : -1,
    hash: typeof raw["hash"] === "string" ? raw["hash"] : null,
  };
}

function parseAssetEntries(raw: unknown): AssetEntries {
  if (!isRecord(raw)) throw new Error("Manifest assets must be an object");
  return Object.fromEntries(
    Object.entries(raw).map(([path, e]): [string, AssetEntry] => {
      if (!isRecord(e) || typeof e["hash"] !== "string" || typeof e["url"] !== "string") {
        throw new Error(`Manifest asset "${path}" needs string "hash" and "url"`);
      }
      return [path, { hash: e["hash"], url: e["url"] }];
    }),
  );
}

function parseEntries(raw: unknown): ManifestEntries {
  if (!isRecord(raw)) throw new Error("Manifest container must be an object");
  return Object.fromEntries(Object.entries(raw).map(([path, e]) => [path, parseEntry(path, e)]));
}

/**
 * Parses a manifest file. Also accepts the original unversioned format
 * (`{ "team:<id>": { "<path>": { id, url, hash } } }`).
 */
export function parseManifest(json: string): Manifest {
  const raw: unknown = JSON.parse(json);
  if (!isRecord(raw)) throw new Error("Manifest must be a JSON object");
  const containers = raw["version"] === 1 ? raw["containers"] : raw;
  if (raw["version"] !== undefined && raw["version"] !== 1) {
    throw new Error(`Unsupported manifest version ${String(raw["version"])}`);
  }
  if (!isRecord(containers)) throw new Error('Manifest is missing "containers"');
  const assets = raw["version"] === 1 ? (raw["assets"] ?? {}) : {};
  if (!isRecord(assets)) throw new Error('Manifest "assets" must be an object');
  return {
    version: 1,
    containers: Object.fromEntries(
      Object.entries(containers).map(([key, entries]) => [key, parseEntries(entries)]),
    ),
    assets: Object.fromEntries(
      Object.entries(assets).map(([key, entries]) => [key, parseAssetEntries(entries)]),
    ),
  };
}

export function serializeManifest(manifest: Manifest): string {
  return `${JSON.stringify(manifest, null, 2)}\n`;
}
