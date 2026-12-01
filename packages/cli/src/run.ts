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
import { LinearTarget } from "@linopress/linear";
import { generateMarkdown, readMarkdownPages } from "@linopress/typedoc";
import { type EditionConfig, type LoadedConfig, loadConfig } from "./config.ts";
import { makeFooter, type Repository, repositoryWebUrl } from "./footer.ts";

export const USAGE = `Usage: linopress <command> [edition] [options]

Commands
  plan    Show what a sync would change (never writes)
  push    Sync an edition to Linear (use --dry-run to only plan)
  print   Print the Markdown each doc would get

Source (or set it per edition in linopress.config.ts)
  --typedoc <file>    TypeDoc options file to run (typedoc-plugin-markdown)
  --dir <dir>         Folder of already-generated Markdown

Target
  --team <id>         Linear team to hold the docs
  --project <id>      Linear project to hold the docs
  --flat              Top-level docs with title prefixes instead of nesting under the index
  --title <title>     Index doc title / flat prefix (default "API Reference")
  --manifest <file>   Sync state file (default .linopress-manifest.json)

Other
  --config <file>     Config file (default linopress.config.{ts,mts,js,mjs})
  --dry-run           push: plan only, change nothing
  --verbose           plan: also list unchanged docs
  -h, --help

Environment
  LINEAR_API_KEY      Linear personal API key, required by push`;

export interface RunContext {
  readonly cwd: string;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly stdout: (text: string) => void;
  readonly stderr: (text: string) => void;
  /** Overridable for tests. */
  readonly createTarget?: (container: Container, apiKey: string) => DocumentTarget;
}

class UsageError extends Error {}

interface Resolved {
  readonly name: string | undefined;
  readonly edition: EditionConfig;
  readonly container: Container | null;
  readonly mode: LayoutMode;
  readonly title: string;
  readonly manifestPath: string;
}

function resolveEdition(
  loaded: LoadedConfig | null,
  editionName: string | undefined,
  flags: Record<string, string | boolean | undefined>,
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
  const fromConfig = (name && config?.editions[name]) || {};

  const str = (k: string) => (typeof flags[k] === "string" ? (flags[k] as string) : undefined);
  const typedoc = str("typedoc");
  const dir = str("dir");
  if (!name && names.length > 1 && !typedoc && !dir) {
    throw new UsageError(`Pick an edition: ${names.join(", ")}`);
  }
  // A source flag replaces the config's source entirely.
  const { typedoc: configTypedoc, dir: configDirSource, ...rest } = fromConfig;
  const edition: EditionConfig = typedoc
    ? { ...rest, typedoc: resolve(cwd, typedoc) }
    : dir
      ? { ...rest, dir: resolve(cwd, dir) }
      : {
          ...rest,
          ...(configTypedoc && { typedoc: resolve(configDir, configTypedoc) }),
          ...(configDirSource && { dir: resolve(configDir, configDirSource) }),
        };

  const team = str("team");
  const project = str("project");
  if (team && project) throw new UsageError("Pass --team or --project, not both");
  const linear = fromConfig.linear;
  const container: Container | null = team
    ? { type: "team", id: team }
    : project
      ? { type: "project", id: project }
      : linear
        ? "team" in linear
          ? { type: "team", id: linear.team }
          : { type: "project", id: linear.project }
        : null;

  return {
    name,
    edition,
    container,
    mode: flags["flat"] ? "flat" : (fromConfig.layout ?? "nested"),
    title: str("title") ?? fromConfig.title ?? "API Reference",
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

async function loadPages(edition: EditionConfig, cwd: string): Promise<Loaded> {
  if (edition.typedoc) {
    const options = resolve(cwd, edition.typedoc);
    const { out, pages } = await generateMarkdown({ options, overrides: { logLevel: "Warn" } });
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

/** Runs the CLI. Returns the process exit code. */
const OPTIONS = {
  typedoc: { type: "string" },
  dir: { type: "string" },
  team: { type: "string" },
  project: { type: "string" },
  flat: { type: "boolean" },
  title: { type: "string" },
  manifest: { type: "string" },
  config: { type: "string" },
  "dry-run": { type: "boolean" },
  verbose: { type: "boolean" },
  help: { type: "boolean", short: "h" },
} as const;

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

  try {
    if (!["plan", "push", "print"].includes(command))
      throw new UsageError(`Unknown command "${command}"`);
    if (extra.length > 0) throw new UsageError(`Unexpected arguments: ${extra.join(" ")}`);

    const config = await loadConfig(ctx.cwd, parsed.values.config);
    const r = resolveEdition(config, editionName, parsed.values, ctx.cwd);
    const { pages, source, assets } = await loadPages(r.edition, ctx.cwd);
    const nodes = layoutPages(pages, { mode: r.mode, rootTitle: r.title });
    const sha = git(ctx.cwd, ["rev-parse", "HEAD"]);
    const footer = makeFooter({
      source,
      sha,
      repository: findRepository(ctx.cwd, config?.config.repository, sha, ctx.stderr),
      displayBase: realpathSync(config?.dir ?? ctx.cwd),
    });

    if (command === "print") {
      for (const node of nodes) {
        const { content } = renderDoc(node, { urlFor: pendingUrl, footer });
        ctx.stdout(
          `<!-- ${node.path} · "${node.title}" · parent: ${node.parentPath ?? "(top level)"} -->\n`,
        );
        ctx.stdout(`${content.trimEnd()}\n\n`);
      }
      return 0;
    }

    const manifest = await readManifest(r.manifestPath);
    // Scoped by edition, so two editions synced to the same container keep separate entries.
    const key = r.container ? `${r.name ? `${r.name}@` : ""}${containerKey(r.container)}` : null;
    const entries = (key && manifest.containers[key]) || {};
    const syncAssets = {
      files: assets.assets,
      entries: (key && manifest.assets[key]) || {},
    };
    const header = `${r.name ? `Edition "${r.name}": ` : ""}${pages.length} pages from ${source}, ${r.mode} layout → ${r.container ? containerKey(r.container) : "no container"}`;
    const p = plan(nodes, entries, { footer, assets: syncAssets });

    if (command === "plan" || parsed.values["dry-run"]) {
      ctx.stdout(`${header}\n${formatPlan(p, { verbose: parsed.values.verbose ?? false })}\n`);
      if (!r.container)
        ctx.stdout("\nNo --team/--project given: planned against an empty manifest.\n");
      return 0;
    }

    // push
    if (!r.container || !key) throw new UsageError("push needs --team <id> or --project <id>");
    const apiKey = ctx.env["LINEAR_API_KEY"];
    if (!apiKey) throw new UsageError("LINEAR_API_KEY is not set");
    if (isEmptyPlan(p)) {
      ctx.stdout(`${header}\nUp to date.\n`);
      return 0;
    }
    const container = r.container;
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
      assets: syncAssets,
      onEntriesChange: (e) => save({ ...current, containers: { ...current.containers, [key]: e } }),
      onAssetEntriesChange: (a) => save({ ...current, assets: { ...current.assets, [key]: a } }),
      onEvent: (e) => {
        if (e.kind !== "unchanged") ctx.stdout(`  ${e.kind.padEnd(9)} ${e.path}  ${e.url}\n`);
      },
    });
    ctx.stdout("Done.\n");
    return 0;
  } catch (error) {
    if (error instanceof UsageError) {
      ctx.stderr(`linopress: ${error.message}\n`);
      return 2;
    }
    const { message, cause } = error as Error;
    ctx.stderr(`linopress: ${message}\n`);
    if (cause !== undefined) {
      ctx.stderr(`  caused by: ${cause instanceof Error ? cause.message : String(cause)}\n`);
    }
    return 1;
  }
}
