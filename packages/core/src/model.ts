/**
 * A single Markdown page produced by a source (for TypeDoc: one module).
 * Its `path` is its identity across runs, so keep it stable.
 */
export interface Page {
  /** POSIX path relative to the edition root, e.g. `client.md` or `internal/retry.md`. */
  readonly path: string;
  /** Human title, without any edition prefix. */
  readonly title: string;
  /** Markdown body. Relative `.md` links are rewritten to document URLs at sync time. */
  readonly content: string;
  /** Absolute paths of the source files the page documents (for TypeDoc: the module's file). */
  readonly sources?: readonly string[];
}

/** Where documents live in the target. Linear accepts both teams and projects. */
export type Container =
  | { readonly type: "team"; readonly id: string }
  | { readonly type: "project"; readonly id: string };

/** How pages are arranged in the target. */
export type LayoutMode = "nested" | "flat";

/**
 * A page placed in the target's tree: the unit the engine plans and applies.
 * `parentPath` points at another node's `path` (or `null` for a top-level doc).
 */
export interface DocNode {
  readonly path: string;
  readonly title: string;
  readonly content: string;
  readonly parentPath: string | null;
  readonly sortOrder: number;
  /** The page's source files, if the source knows them. Used by footers, never hashed. */
  readonly sources?: readonly string[];
}

/** Stable string key for a container, used to scope the manifest. */
export function containerKey(container: Container): string {
  return `${container.type}:${container.id}`;
}

/** Parses `team:<id>` / `project:<id>`. */
export function parseContainerKey(key: string): Container {
  const [type, ...rest] = key.split(":");
  const id = rest.join(":");
  if ((type !== "team" && type !== "project") || !id) {
    throw new Error(`Invalid container key "${key}", expected "team:<id>" or "project:<id>"`);
  }
  return { type, id };
}
