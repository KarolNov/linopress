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
}

export function emptyManifest(): Manifest {
  return { version: 1, containers: {} };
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
    // Older (spike) entries lack these; empty values make the next sync re-assert them.
    title: typeof raw["title"] === "string" ? raw["title"] : "",
    parentPath: typeof raw["parentPath"] === "string" ? raw["parentPath"] : null,
    sortOrder: typeof raw["sortOrder"] === "number" ? raw["sortOrder"] : -1,
    hash: typeof raw["hash"] === "string" ? raw["hash"] : null,
  };
}

function parseEntries(raw: unknown): ManifestEntries {
  if (!isRecord(raw)) throw new Error("Manifest container must be an object");
  return Object.fromEntries(Object.entries(raw).map(([path, e]) => [path, parseEntry(path, e)]));
}

/**
 * Parses a manifest file. Also accepts the spike's unversioned format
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
  return {
    version: 1,
    containers: Object.fromEntries(
      Object.entries(containers).map(([key, entries]) => [key, parseEntries(entries)]),
    ),
  };
}

export function serializeManifest(manifest: Manifest): string {
  return `${JSON.stringify(manifest, null, 2)}\n`;
}
