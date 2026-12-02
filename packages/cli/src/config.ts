/**
 * `defineConfig` and the types of `linopress.config.ts`, plus `validateConfig` and `loadConfig`.
 *
 * @module linopress-cli/config
 */
import { access } from "node:fs/promises";
import { dirname, isAbsolute, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { LayoutMode } from "@linopress/core";

interface EditionSource {
  /** A TypeDoc options file; Linopress runs TypeDoc with typedoc-plugin-markdown. */
  readonly typedoc?: string;
  /**
   * TypeDoc options applied over the `typedoc` file, so one file can serve several editions:
   * `{ excludeInternal: true }` for the public one. Ignored with `dir`.
   */
  readonly typedocOptions?: Readonly<Record<string, unknown>>;
  /** Or: a folder of already-generated Markdown. */
  readonly dir?: string;
  /** Title of the index page (and the title prefix in flat layout). Defaults to "API Reference". */
  readonly title?: string;
}

/** An edition synced to Linear Documents. Without `team` or `project` it can be planned, not pushed. */
export interface LinearEditionConfig extends EditionSource {
  readonly target: "linear";
  readonly team?: string | undefined;
  readonly project?: string | undefined;
  /** `nested` (default) puts docs under the index doc; `flat` keeps them top-level. */
  readonly layout?: LayoutMode;
}

/** An edition written as Markdown files, for VitePress or any other static site generator. */
export interface MarkdownEditionConfig extends EditionSource {
  readonly target: "markdown";
  /**
   * Folder to write to. Linopress only deletes files it wrote there (listed in its
   * `.linopress.json`), so it can share the folder with a site's config and hand-written pages.
   */
  readonly out: string;
}

/** One edition of the docs, e.g. `internal` (with `@internal`, to Linear) or `public` (to files). */
export type EditionConfig = LinearEditionConfig | MarkdownEditionConfig;

export interface LinopressConfig {
  readonly editions: Readonly<Record<string, EditionConfig>>;
  /** Linear sync state. Defaults to `.linopress-manifest.json`. */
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

const TOP_KEYS = ["editions", "manifest", "repository"];
const SOURCE_KEYS = ["typedoc", "typedocOptions", "dir", "title", "target"];
const TARGET_KEYS: Record<EditionConfig["target"], readonly string[]> = {
  linear: ["team", "project", "layout"],
  markdown: ["out"],
};

/**
 * True when `a` and `b` are the same folder or one is inside the other.
 *
 * @internal
 */
export function overlaps(a: string, b: string): boolean {
  const inside = (x: string, y: string) => {
    const rel = relative(y, x);
    return !rel.startsWith("..") && !isAbsolute(rel);
  };
  return inside(a, b) || inside(b, a);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Checks a config's shape and returns it typed. Throws one error listing every problem, with the
 * path to each (`editions.public.out`), so typos and leftovers don't silently do nothing.
 * `dir` is the config file's folder, which relative `out` folders resolve against.
 */
export function validateConfig(raw: unknown, dir: string = process.cwd()): LinopressConfig {
  const problems: string[] = [];
  const fail = (path: string, message: string) => problems.push(`${path}: ${message}`);
  const optionalString = (obj: Record<string, unknown>, key: string, path: string) => {
    const v = obj[key];
    if (v !== undefined && (typeof v !== "string" || v.trim() === "")) {
      fail(`${path}.${key}`, "must be a non-empty string");
    }
  };

  if (!isRecord(raw))
    throw new Error("The config must export an object: defineConfig({ editions })");
  for (const key of Object.keys(raw)) {
    if (!TOP_KEYS.includes(key)) fail(key, `unknown option (expected ${TOP_KEYS.join(", ")})`);
  }
  optionalString(raw, "manifest", "config");
  optionalString(raw, "repository", "config");
  const editions = raw["editions"];
  // Markdown output folders seen so far: each edition's record must be its own.
  const outs: { name: string; out: string }[] = [];
  if (!isRecord(editions)) {
    fail("editions", "must be an object of named editions");
  } else {
    for (const [name, edition] of Object.entries(editions)) {
      const at = `editions.${name}`;
      if (!/^[\w.-]+$/.test(name)) fail(at, "edition names may only use letters, digits, _ . -");
      if (!isRecord(edition)) {
        fail(at, "must be an object");
        continue;
      }
      if ("linear" in edition) {
        fail(`${at}.linear`, 'replaced by target: "linear" with team / project on the edition');
      }
      const target = edition["target"];
      if (target !== "linear" && target !== "markdown") {
        fail(`${at}.target`, 'must be "linear" or "markdown"');
        continue;
      }
      const allowed = [...SOURCE_KEYS, ...TARGET_KEYS[target], "linear"];
      for (const key of Object.keys(edition)) {
        if (allowed.includes(key)) continue;
        const other = target === "linear" ? "markdown" : "linear";
        fail(
          `${at}.${key}`,
          TARGET_KEYS[other].includes(key)
            ? `only applies to target: "${other}"`
            : "unknown option",
        );
      }
      for (const key of ["typedoc", "dir", "title", "team", "project", "out"]) {
        optionalString(edition, key, at);
      }
      if (edition["typedoc"] !== undefined && edition["dir"] !== undefined) {
        fail(at, "set typedoc or dir, not both");
      }
      if (edition["typedocOptions"] !== undefined && !isRecord(edition["typedocOptions"])) {
        fail(`${at}.typedocOptions`, "must be an object of TypeDoc options");
      }
      if (target === "linear") {
        if (edition["team"] !== undefined && edition["project"] !== undefined) {
          fail(at, "set team or project, not both");
        }
        const layout = edition["layout"];
        if (layout !== undefined && layout !== "nested" && layout !== "flat") {
          fail(`${at}.layout`, 'must be "nested" or "flat"');
        }
      } else if (edition["out"] === undefined) {
        fail(`${at}.out`, 'is required for target: "markdown"');
      } else if (typeof edition["out"] === "string" && edition["out"].trim() !== "") {
        const out = resolve(dir, edition["out"]);
        const other = outs.find((o) => overlaps(o.out, out));
        if (other) {
          fail(
            `${at}.out`,
            `overlaps editions.${other.name}.out; each Markdown edition needs its own folder, or ` +
              "they would delete each other's files",
          );
        }
        outs.push({ name, out });
      }
    }
  }
  if (problems.length > 0) {
    throw new Error(`Invalid config:\n${problems.map((p) => `  - ${p}`).join("\n")}`);
  }
  return raw as unknown as LinopressConfig;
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
    const mod = (await import(pathToFileURL(candidate).href)) as { default?: unknown };
    if (mod.default === undefined) {
      throw new Error(`${candidate} must default-export defineConfig({ editions })`);
    }
    try {
      return { config: validateConfig(mod.default, dirname(candidate)), dir: dirname(candidate) };
    } catch (error) {
      throw new Error(`${candidate}: ${(error as Error).message}`);
    }
  }
  return null;
}
