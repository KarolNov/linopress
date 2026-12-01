import { access } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { LayoutMode } from "@linopress/core";

/** One edition of the docs, e.g. `internal` (with `@internal`) or `public`. */
export interface EditionConfig {
  /** A TypeDoc options file; Linopress runs TypeDoc with typedoc-plugin-markdown. */
  readonly typedoc?: string;
  /** Or: a folder of already-generated Markdown. */
  readonly dir?: string;
  /** Title of the index doc (and the title prefix in flat mode). Defaults to "API Reference". */
  readonly title?: string;
  /** `nested` (default) puts pages under the index doc; `flat` keeps them top-level. */
  readonly layout?: LayoutMode;
  /** Where the edition is synced. Omit for editions that only publish Markdown. */
  readonly linear?: { readonly team: string } | { readonly project: string };
}

export interface LinopressConfig {
  readonly editions: Readonly<Record<string, EditionConfig>>;
  /** Manifest file (sync state). Defaults to `.linopress-manifest.json`. */
  readonly manifest?: string;
  /**
   * Repository that doc footers link to, at the synced commit: a web URL
   * (`https://github.com/acme/billing`, `github.com/acme/billing`), an SSH remote, or GitHub
   * shorthand (`acme/billing`). Defaults to the git `origin` remote. Without either, or when the
   * commit isn't on a remote branch, footers name the files without links.
   */
  readonly repository?: string;
}

/** Identity helper that gives `linopress.config.ts` type checking. */
export function defineConfig(config: LinopressConfig): LinopressConfig {
  return config;
}

export const CONFIG_FILES: readonly string[] = [
  "linopress.config.ts",
  "linopress.config.mts",
  "linopress.config.js",
  "linopress.config.mjs",
];

export interface LoadedConfig {
  readonly config: LinopressConfig;
  /** Directory of the config file; relative paths in the config resolve against it. */
  readonly dir: string;
}

/**
 * Loads `linopress.config.*` from `cwd` (or `file`). TypeScript configs are imported with
 * Node's built-in type stripping (Node ≥ 22.18), so they must use erasable syntax only.
 * Returns `null` when there is no config file.
 */
export async function loadConfig(cwd: string, file?: string): Promise<LoadedConfig | null> {
  const candidates = file ? [resolve(cwd, file)] : CONFIG_FILES.map((f) => resolve(cwd, f));
  for (const candidate of candidates) {
    try {
      await access(candidate);
    } catch {
      if (file) throw new Error(`Config file not found: ${candidate}`);
      continue;
    }
    const mod = (await import(pathToFileURL(candidate).href)) as { default?: LinopressConfig };
    if (!mod.default?.editions)
      throw new Error(`${candidate} must default-export defineConfig({ editions })`);
    return { config: mod.default, dir: dirname(candidate) };
  }
  return null;
}
