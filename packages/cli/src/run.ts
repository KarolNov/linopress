import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { readFile, rename, rm, writeFile } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import { parseArgs } from "node:util";
import {
  apply,
  type CollectedAssets,
  type Container,
  collectAssets,
  containerKey,
  type DocumentTarget,
  emptyManifest,
  formatPlan,
  isEmptyPlan,
  type LayoutMode,
  layoutPages,
  type Manifest,
  type Page,
  parseManifest,
  pendingUrl,
  plan,
  renderDoc,
  serializeManifest,
} from "@linopress/core";
import { LinearTarget, linearTransforms } from "@linopress/linear";
import {
  adoptedPaths,
  applyFiles,
  formatFilePlan,
  isEmptyFilePlan,
  markdownTransforms,
  planFiles,
  readOutputState,
  renderMarkdownEdition,
} from "@linopress/markdown";
import { generateMarkdown, readMarkdownPages } from "@linopress/typedoc";
import { type EditionConfig, type LoadedConfig, loadConfig, overlaps } from "./config.ts";
import { makeFooter, makeHeader, type Repository, repositoryWebUrl } from "./footer.ts";

export const USAGE = `Usage: linopress <command> [edition | --all] [options]

Commands
  plan    Show what publishing would change (never writes)
  push    Publish an edition to its target: Linear, or Markdown files (--dry-run to only plan)
  print   Print the Markdown each page would get, without writing anything

Editions come from linopress.config.ts; --all runs the command for every edition in it.

Source (replaces the edition's source)
  --typedoc <file>    TypeDoc options file to run (typedoc-plugin-markdown)
  --dir <dir>         Folder of already-generated Markdown

Target (replaces the edition's target)
  --team <id>         Linear team to hold the docs
  --project <id>      Linear project to hold the docs
  --out <dir>         Write Markdown files to this folder instead of Linear

Markdown
  --force             push: replace files in the output folder that Linopress didn't write

Linear
  --flat              Top-level docs with title prefixes instead of nesting under the index
  --manifest <file>   Sync state file (default .linopress-manifest.json)

Other
  --title <title>     Index page title / flat prefix (default "API Reference")
  --all               Run for every edition in the config
  --config <file>     Config file (default linopress.config.{ts,mts,js,mjs})
  --dry-run           push: plan only, change nothing
  --verbose           plan: also list unchanged docs and files
  -h, --help

Environment
  LINEAR_API_KEY      Linear personal API key, required to push to Linear`;

export interface RunContext {
  readonly cwd: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly stdout: (text: string) => void;
  readonly stderr: (text: string) => void;
  /** Overridable for tests. */
  readonly createTarget?: (container: Container, apiKey: string) => DocumentTarget;
}

class UsageError extends Error {}

type Flags = Record<string, string | boolean | undefined>;

interface EditionSource {
  readonly typedoc?: string;
  readonly typedocOptions?: Readonly<Record<string, unknown>>;
  /** Folder relative paths in `typedocOptions` resolve against: the config file's. */
  readonly typedocOptionsBase?: string;
  readonly dir?: string;
}

/** Where an edition goes, with paths resolved. */
type TargetSpec =
  | { readonly kind: "linear"; readonly container: Container | null; readonly mode: LayoutMode }
  | { readonly kind: "markdown"; readonly out: string };

interface Resolved {
  readonly name: string | undefined;
  readonly source: EditionSource;
  readonly target: TargetSpec;
  readonly title: string;
  readonly manifestPath: string;
}

const SOURCE_FLAGS = ["typedoc", "dir"];
const TARGET_FLAGS = ["team", "project", "out"];
/** Per-edition settings that make no sense applied to every edition at once. */
const EDITION_FLAGS = ["flat", "title", "manifest"];

function resolveEdition(
  loaded: LoadedConfig | null,
  editionName: string | undefined,
  flags: Flags,
  cwd: string,
): Resolved {
  const config = loaded?.config;
  // Paths from flags are relative to cwd; paths from the config, to the config file.
  const configDir = loaded?.dir ?? cwd;
  const names = Object.keys(config?.editions ?? {});
  const name = editionName ?? (names.length === 1 ? names[0] : undefined);
  if (editionName && !config?.editions[editionName]) {
    throw new UsageError(
      `Unknown edition "${editionName}"${names.length ? ` (have: ${names.join(", ")})` : " (no config file)"}`,
    );
  }
  const fromConfig: EditionConfig | undefined = name ? config?.editions[name] : undefined;

  const str = (k: string) => (typeof flags[k] === "string" ? (flags[k] as string) : undefined);
  const typedoc = str("typedoc");
  const dir = str("dir");
  if (!name && names.length > 1 && !typedoc && !dir) {
    throw new UsageError(`Pick an edition (${names.join(", ")}) or pass --all`);
  }
  // The edition's TypeDoc options (e.g. `excludeInternal` for a public edition) stay with
  // --typedoc: dropping them would quietly publish what the edition is meant to leave out.
  const typedocOptions = fromConfig?.typedocOptions && {
    typedocOptions: fromConfig.typedocOptions,
    typedocOptionsBase: configDir,
  };
  // Otherwise a source flag replaces the config's source.
  const source: EditionSource = typedoc
    ? { typedoc: resolve(cwd, typedoc), ...typedocOptions }
    : dir
      ? { dir: resolve(cwd, dir) }
      : {
          ...(fromConfig?.typedoc && { typedoc: resolve(configDir, fromConfig.typedoc) }),
          ...typedocOptions,
          ...(fromConfig?.dir && { dir: resolve(configDir, fromConfig.dir) }),
        };

  // So does a target flag.
  const team = str("team");
  const project = str("project");
  const out = str("out");
  if ([team, project, out].filter(Boolean).length > 1) {
    throw new UsageError("Pass one of --team, --project or --out");
  }
  // A container flag only moves the edition; its configured layout still applies.
  const configuredLayout = fromConfig?.target === "linear" ? fromConfig.layout : undefined;
  const mode: LayoutMode = flags["flat"] ? "flat" : (configuredLayout ?? "nested");
  let target: TargetSpec;
  if (out) target = { kind: "markdown", out: resolve(cwd, out) };
  else if (team) target = { kind: "linear", container: { type: "team", id: team }, mode };
  else if (project) target = { kind: "linear", container: { type: "project", id: project }, mode };
  else if (fromConfig?.target === "markdown")
    target = { kind: "markdown", out: resolve(configDir, fromConfig.out) };
  else {
    const c = fromConfig;
    const container: Container | null = c?.team
      ? { type: "team", id: c.team }
      : c?.project
        ? { type: "project", id: c.project }
        : null;
    target = { kind: "linear", container, mode };
  }
  if (target.kind === "markdown" && flags["flat"]) {
    throw new UsageError("--flat only applies to Linear; Markdown files keep the source's folders");
  }

  return {
    name,
    source,
    target,
    title: str("title") ?? fromConfig?.title ?? "API Reference",
    manifestPath: str("manifest")
      ? resolve(cwd, str("manifest") as string)
      : resolve(configDir, config?.manifest ?? ".linopress-manifest.json"),
  };
}

interface Loaded {
  readonly pages: Page[];
  readonly source: string;
  /** The images the pages embed, read from the edition's output folder. */
  readonly assets: CollectedAssets;
}

/** Reads edition-relative files from `root`; `undefined` when missing. */
function readFrom(root: string) {
  return async (path: string): Promise<Uint8Array | undefined> => {
    try {
      return await readFile(join(root, ...path.split("/")));
    } catch (error) {
      const code = (error as { code?: unknown }).code;
      if (code === "ENOENT" || code === "EISDIR" || code === "ENOTDIR") return undefined;
      throw error;
    }
  };
}

async function loadPages(edition: EditionSource, cwd: string): Promise<Loaded> {
  if (edition.typedoc) {
    const options = resolve(cwd, edition.typedoc);
    const { out, pages } = await generateMarkdown({
      options,
      overrides: { logLevel: "Warn", ...edition.typedocOptions },
      ...(edition.typedocOptionsBase && { overridesBase: edition.typedocOptionsBase }),
    });
    try {
      // TypeDoc copied embedded images to `_media/`; read them before the temp dir goes.
      const assets = await collectAssets(pages, readFrom(out));
      return { pages, source: relative(cwd, options), assets };
    } finally {
      await rm(out, { recursive: true, force: true });
    }
  }
  if (edition.dir) {
    const dir = resolve(cwd, edition.dir);
    const pages = await readMarkdownPages(dir);
    return { pages, source: relative(cwd, dir), assets: await collectAssets(pages, readFrom(dir)) };
  }
  throw new UsageError(
    "No source: pass --typedoc <typedoc.json> or --dir <markdown dir>, or set one in the config",
  );
}

async function readManifest(path: string): Promise<Manifest> {
  let json: string;
  try {
    json = await readFile(path, "utf8");
  } catch (error) {
    // Only a missing file means "nothing synced yet"; anything else would duplicate every doc.
    if ((error as { code?: unknown }).code === "ENOENT") return emptyManifest();
    throw error;
  }
  return parseManifest(json);
}

function git(cwd: string, args: string[]): string | null {
  try {
    const out = execFileSync("git", args, { cwd, stdio: ["ignore", "pipe", "ignore"] });
    return out.toString().trim() || null;
  } catch {
    return null;
  }
}

/**
 * The repository footers link to: `repository` from the config, else the `origin` remote (or the
 * only remote). `null` outside a git checkout, when the URL isn't recognized (with a warning), or
 * when `sha` isn't on any remote-tracking branch, since the web host wouldn't have that commit.
 */
function findRepository(
  cwd: string,
  configured: string | undefined,
  sha: string | null,
  warn: (text: string) => void,
): Repository | null {
  const root = git(cwd, ["rev-parse", "--show-toplevel"]);
  if (!root || !sha) return null;
  const remotes = git(cwd, ["remote"])?.split("\n") ?? [];
  const remote = remotes.includes("origin") ? "origin" : remotes.length === 1 ? remotes[0] : null;
  const ref = configured ?? (remote ? git(cwd, ["remote", "get-url", remote]) : null);
  if (!ref) return null;
  const url = repositoryWebUrl(ref);
  if (!url) {
    const from = configured !== undefined ? "`repository` in the config" : `remote "${remote}"`;
    warn(
      `linopress: footers won't link to the source: ${from} (${ref}) isn't a recognized ` +
        "repository URL. Set `repository` to its web URL, e.g. https://github.com/acme/billing.\n",
    );
    return null;
  }
  if (!git(cwd, ["branch", "-r", "--contains", sha])) {
    warn(
      `linopress: footers won't link to the source: commit ${sha.slice(0, 7)} isn't on any ` +
        "remote branch yet. Push it (or run from CI) to get links.\n",
    );
    return null;
  }
  return { url, root: realpathSync(root) };
}

const OPTIONS = {
  typedoc: { type: "string" },
  dir: { type: "string" },
  team: { type: "string" },
  project: { type: "string" },
  out: { type: "string" },
  force: { type: "boolean" },
  flat: { type: "boolean" },
  title: { type: "string" },
  manifest: { type: "string" },
  config: { type: "string" },
  all: { type: "boolean" },
  "dry-run": { type: "boolean" },
  verbose: { type: "boolean" },
  help: { type: "boolean", short: "h" },
} as const;

type Command = "plan" | "push" | "print";

/** What every edition of one run shares: the config, and the commit (looked up once). */
interface Shared {
  readonly command: Command;
  readonly flags: Flags;
  readonly config: LoadedConfig | null;
  readonly sha: string | null;
  /** The repository footers link to; looked up on first use, so its warnings print once. */
  readonly repository: () => Repository | null;
}

/**
 * `README.md` (TypeDoc's default entry page), or `index.md` when that's what the source has. Only
 * for the Markdown target: Linear editions keep `README.md`, so existing synced docs don't move.
 */
function indexPathOf(pages: readonly Page[]): string {
  const has = (p: string) => pages.some((page) => page.path === p);
  return !has("README.md") && has("index.md") ? "index.md" : "README.md";
}

function listProblems(
  title: string,
  byPage: Readonly<Record<string, readonly string[]>>,
): string[] {
  const entries = Object.entries(byPage);
  if (entries.length === 0) return [];
  return ["", title, ...entries.map(([path, targets]) => `  ${path} → ${targets.join(", ")}`)];
}

/** Runs `shared.command` for one edition. */
async function runEdition(r: Resolved, shared: Shared, ctx: RunContext): Promise<void> {
  const { command, flags, config } = shared;
  const { pages, source, assets } = await loadPages(r.source, ctx.cwd);
  const label = r.name ? `Edition "${r.name}": ` : "";
  const displayBase = realpathSync(config?.dir ?? ctx.cwd);
  if (r.target.kind === "markdown") {
    const indexPath = indexPathOf(pages);
    const { out } = r.target;
    if (r.source.dir && overlaps(out, r.source.dir)) {
      throw new UsageError(
        `The output folder ${relative(ctx.cwd, out) || "."} overlaps the source`,
      );
    }
    const nodes = layoutPages(pages, { mode: "nested", rootTitle: r.title, indexPath });
    const edition = renderMarkdownEdition(nodes, assets.assets, {
      transforms: markdownTransforms,
      header: makeHeader({ source, displayBase }),
    });
    if (command === "print") {
      for (const file of edition.files) {
        if (file.kind !== "page") continue;
        ctx.stdout(`<!-- ${file.path} -->\n${new TextDecoder().decode(file.data).trimEnd()}\n\n`);
      }
      return;
    }
    const state = await readOutputState(out, edition.files);
    const p = planFiles(edition.files, state);
    const header = `${label}${pages.length} pages from ${source} → Markdown files in ${relative(ctx.cwd, out) || "."}`;
    if (command === "plan" || flags["dry-run"]) {
      const lines = [
        header,
        formatFilePlan(p, { verbose: flags["verbose"] === true }),
        ...listProblems("Unresolved links (left as-is):", edition.unresolvedLinks),
        ...listProblems("Missing images and files (left as-is):", edition.missingImages),
      ];
      ctx.stdout(`${lines.join("\n")}\n`);
      return;
    }
    if (isEmptyFilePlan(p)) {
      ctx.stdout(`${header}\nUp to date.\n`);
      return;
    }
    const adopted = adoptedPaths(p);
    if (adopted.length > 0 && !flags["force"]) {
      throw new UsageError(
        `${relative(ctx.cwd, out) || "."} has files Linopress didn't write: ${adopted.join(", ")}. ` +
          "Move them, or pass --force to replace them (they are then deleted when their pages go away)",
      );
    }
    ctx.stdout(`${header}\n`);
    await applyFiles({
      out,
      files: edition.files,
      plan: p,
      owned: state.owned,
      force: flags["force"] === true,
      onEvent: (e) => ctx.stdout(`  ${e.kind.padEnd(9)} ${e.path}\n`),
    });
    ctx.stdout("Done.\n");
    return;
  }

  const { container, mode } = r.target;
  const nodes = layoutPages(pages, { mode, rootTitle: r.title });
  const footer = makeFooter({
    source,
    sha: shared.sha,
    repository: shared.repository(),
    displayBase,
  });
  const transforms = linearTransforms;

  if (command === "print") {
    for (const node of nodes) {
      const { content } = renderDoc(node, { urlFor: pendingUrl, footer, transforms });
      ctx.stdout(
        `<!-- ${node.path} · "${node.title}" · parent: ${node.parentPath ?? "(top level)"} -->\n`,
      );
      ctx.stdout(`${content.trimEnd()}\n\n`);
    }
    return;
  }

  // Read per edition: with --all, an earlier edition may have saved its entries to the same file.
  const manifest = await readManifest(r.manifestPath);
  // Scoped by edition, so two editions synced to the same container keep separate entries.
  const key = container ? `${r.name ? `${r.name}@` : ""}${containerKey(container)}` : null;
  const entries = (key && manifest.containers[key]) || {};
  const syncAssets = {
    files: assets.assets,
    entries: (key && manifest.assets[key]) || {},
  };
  const header = `${label}${pages.length} pages from ${source}, ${mode} layout → ${container ? containerKey(container) : "no Linear team or project"}`;
  const p = plan(nodes, entries, { footer, assets: syncAssets, transforms });

  if (command === "plan" || flags["dry-run"]) {
    ctx.stdout(`${header}\n${formatPlan(p, { verbose: flags["verbose"] === true })}\n`);
    if (!container) ctx.stdout("\nNo --team/--project given: planned against an empty manifest.\n");
    return;
  }

  // push
  if (!container || !key) {
    throw new UsageError(
      `push needs a Linear team or project: pass --team <id> or --project <id>${r.name ? `, or set team / project on edition "${r.name}"` : ""}`,
    );
  }
  const apiKey = ctx.env["LINEAR_API_KEY"];
  if (!apiKey) throw new UsageError("LINEAR_API_KEY is not set");
  if (isEmptyPlan(p)) {
    ctx.stdout(`${header}\nUp to date.\n`);
    return;
  }
  const target = ctx.createTarget?.(container, apiKey) ?? new LinearTarget({ container, apiKey });
  // Write-then-rename, so a crash mid-write never leaves a truncated manifest.
  let current = manifest;
  const save = async (next: Manifest) => {
    current = next;
    const tmp = `${r.manifestPath}.tmp`;
    await writeFile(tmp, serializeManifest(next));
    await rename(tmp, r.manifestPath);
  };
  ctx.stdout(`${header}\n`);
  await apply({
    nodes,
    entries,
    target,
    footer,
    transforms,
    assets: syncAssets,
    onEntriesChange: (e) => save({ ...current, containers: { ...current.containers, [key]: e } }),
    onAssetEntriesChange: (a) => save({ ...current, assets: { ...current.assets, [key]: a } }),
    onEvent: (e) => {
      if (e.kind !== "unchanged") ctx.stdout(`  ${e.kind.padEnd(9)} ${e.path}  ${e.url}\n`);
    },
  });
  ctx.stdout("Done.\n");
}

function reportError(error: unknown, ctx: RunContext, prefix = ""): number {
  if (error instanceof UsageError) {
    ctx.stderr(`linopress: ${prefix}${error.message}\n`);
    return 2;
  }
  const { message, cause } = error as Error;
  ctx.stderr(`linopress: ${prefix}${message}\n`);
  if (cause !== undefined) {
    ctx.stderr(`  caused by: ${cause instanceof Error ? cause.message : String(cause)}\n`);
  }
  return 1;
}

/** Runs the CLI. Returns the process exit code. */
export async function run(argv: readonly string[], ctx: RunContext): Promise<number> {
  let parsed: ReturnType<
    typeof parseArgs<{ args: string[]; allowPositionals: true; options: typeof OPTIONS }>
  >;
  try {
    parsed = parseArgs({ args: [...argv], allowPositionals: true, options: OPTIONS });
  } catch (error) {
    ctx.stderr(`${(error as Error).message}\n\n${USAGE}\n`);
    return 2;
  }

  const [command, editionName, ...extra] = parsed.positionals;
  if (parsed.values.help || !command) {
    (parsed.values.help ? ctx.stdout : ctx.stderr)(`${USAGE}\n`);
    return parsed.values.help ? 0 : 2;
  }
  const flags: Flags = parsed.values;

  let editions: (string | undefined)[];
  let shared: Shared;
  try {
    if (command !== "plan" && command !== "push" && command !== "print")
      throw new UsageError(`Unknown command "${command}"`);
    if (extra.length > 0) throw new UsageError(`Unexpected arguments: ${extra.join(" ")}`);

    const config = await loadConfig(ctx.cwd, parsed.values.config);
    if (flags["all"]) {
      if (editionName) throw new UsageError(`Pass an edition or --all, not both`);
      const conflicting = [...SOURCE_FLAGS, ...TARGET_FLAGS, ...EDITION_FLAGS].filter(
        (f) => flags[f] !== undefined,
      );
      if (conflicting.length > 0) {
        throw new UsageError(
          `--all runs each edition as configured; drop ${conflicting.map((f) => `--${f}`).join(", ")}`,
        );
      }
      editions = Object.keys(config?.config.editions ?? {});
      if (editions.length === 0) throw new UsageError("--all needs editions in a config file");
    } else {
      editions = [editionName];
    }

    const sha = git(ctx.cwd, ["rev-parse", "HEAD"]);
    let repository: Repository | null | undefined;
    shared = {
      command,
      flags,
      config,
      sha,
      repository: () => {
        repository ??= findRepository(ctx.cwd, config?.config.repository, sha, ctx.stderr);
        return repository;
      },
    };
  } catch (error) {
    return reportError(error, ctx);
  }

  // Editions are independent: with --all, one failing doesn't stop the others.
  let code = 0;
  for (const [i, name] of editions.entries()) {
    if (i > 0) ctx.stdout("\n");
    try {
      const r = resolveEdition(shared.config, name, flags, ctx.cwd);
      await runEdition(r, shared, ctx);
    } catch (error) {
      const prefix = flags["all"] && name ? `edition "${name}": ` : "";
      code = Math.max(code, reportError(error, ctx, prefix));
    }
  }
  return code;
}
