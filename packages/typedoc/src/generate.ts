import { realpathSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type { Page } from "@linopress/core";
import { readMarkdownPages } from "./pages.ts";

export interface GenerateOptions {
  /** Path to a TypeDoc options file (`typedoc.json`). */
  readonly options: string;
  /** Where to write Markdown. Defaults to a fresh temp dir, so the config's `out` is untouched. */
  readonly out?: string;
  /** Extra TypeDoc options, applied over the options file. */
  readonly overrides?: Record<string, unknown>;
  /**
   * Folder that relative paths in `overrides` (`entryPoints`, `tsconfig`, `readme`, ...) resolve
   * against, as paths in an options file resolve against that file. Defaults to the working
   * directory.
   */
  readonly overridesBase?: string;
}

export interface GenerateResult {
  readonly out: string;
  readonly pages: Page[];
}

const MARKDOWN_PLUGIN = "typedoc-plugin-markdown";

/** The parts of typedoc-plugin-markdown's page event we read (`endPage`). */
interface PageEventLike {
  readonly url: string;
  readonly model: unknown;
  readonly project?: {
    getSymbolIdFromReflection?(reflection: unknown): { readonly fileName?: string } | undefined;
  };
}

/**
 * Absolute, symlink-free path, so it compares with the repo root and the footer's display base
 * (also resolved with `realpath`), e.g. under macOS's `/var` → `/private/var`.
 */
function canonical(file: string): string {
  const abs = resolve(file);
  try {
    return realpathSync(abs);
  } catch {
    return abs;
  }
}

/**
 * Source files of a page's reflection. Uses the symbol TypeDoc converted it from, which is known
 * even with `disableSources: true`; falls back to `reflection.sources` when that's recorded.
 */
function sourcesOf(event: PageEventLike): string[] {
  const fromSymbol = event.project?.getSymbolIdFromReflection?.(event.model)?.fileName;
  if (fromSymbol) return [canonical(fromSymbol)];
  const sources = (event.model as { sources?: ReadonlyArray<{ fullFileName?: string }> } | null)
    ?.sources;
  return [
    ...new Set((sources ?? []).flatMap((s) => (s.fullFileName ? [canonical(s.fullFileName)] : []))),
  ];
}

/** Resolves a plugin from this package first, so it works even when it isn't hoisted. */
function resolvePlugin(name: string): string {
  try {
    return fileURLToPath(import.meta.resolve(name));
  } catch {
    return name;
  }
}

/** Reads the options file's `plugin` list, so ours can be added to it rather than replace it. */
async function configuredPlugins(options: GenerateOptions): Promise<string[]> {
  const override = options.overrides?.["plugin"];
  if (override !== undefined) {
    const base = resolve(options.overridesBase ?? ".");
    const list = Array.isArray(override) ? override.map(String) : [];
    return list.map((name) => (name.startsWith(".") ? resolve(base, name) : name));
  }
  try {
    const file = resolve(options.options);
    const parsed: unknown = JSON.parse(await readFile(file, "utf8"));
    const plugin = (parsed as { plugin?: unknown } | null)?.plugin;
    if (!Array.isArray(plugin)) return [];
    // Relative plugin paths are relative to the options file, as TypeDoc reads them.
    return plugin.map((p) => {
      const name = String(p);
      return name.startsWith(".") ? resolve(dirname(file), name) : name;
    });
  } catch {
    // Non-JSON configs (JS, JSONC): TypeDoc reads them itself; fall back to just our plugin.
    return [];
  }
}

/**
 * Runs TypeDoc with typedoc-plugin-markdown and reads the result as pages.
 * `typedoc` and `typedoc-plugin-markdown` are peer dependencies, loaded lazily.
 */
export async function generateMarkdown(options: GenerateOptions): Promise<GenerateResult> {
  const typedoc = await import("typedoc").catch((error: unknown) => {
    const missing = (error as { code?: unknown } | null)?.code === "ERR_MODULE_NOT_FOUND";
    throw new Error(
      missing
        ? "The TypeDoc source needs `typedoc` and `typedoc-plugin-markdown` installed"
        : "Failed to load `typedoc`",
      { cause: error },
    );
  });
  const plugins = [
    resolvePlugin(MARKDOWN_PLUGIN),
    ...(await configuredPlugins(options)).filter((p) => p !== MARKDOWN_PLUGIN),
  ];
  const tempOut = options.out === undefined;
  const out = resolve(options.out ?? (await mkdtemp(join(tmpdir(), "linopress-"))));

  // Options passed to bootstrap resolve paths against the cwd, so overrides go through a reader
  // instead, which runs after the options file and tsconfig and sets them with our base folder.
  const { plugin: _plugin, ...overrides } = options.overrides ?? {};
  const base = resolve(options.overridesBase ?? ".");
  const overridesReader = {
    name: "linopress-overrides",
    order: 1000,
    supportsPackages: false,
    read(container: { setValue(name: string, value: unknown, configPath?: string): void }) {
      for (const [name, value] of Object.entries(overrides)) {
        container.setValue(name, value, base);
      }
    },
  };

  try {
    const app = await typedoc.Application.bootstrapWithPlugins(
      {
        options: resolve(options.options),
        plugin: [...new Set(plugins)],
        out,
        // Stale pages from earlier runs would otherwise be read back and synced.
        cleanOutputDir: true,
      },
      [
        new typedoc.TypeDocReader(),
        new typedoc.TSConfigReader(),
        overridesReader as unknown as InstanceType<typeof typedoc.TypeDocReader>,
      ],
    );
    // Page url → the source files it documents, for footers that link to the code.
    const sources = new Map<string, string[]>();
    (app.renderer as unknown as { on(e: string, f: (e: PageEventLike) => void): void }).on(
      "endPage",
      (event) => {
        const files = sourcesOf(event);
        if (files.length > 0) sources.set(event.url.split(sep).join("/"), files);
      },
    );
    // As TypeDoc's own CLI: validate (dangling {@link}s, unexported types), and with
    // treatWarningsAsErrors or treatValidationWarningsAsErrors stop on warnings, so `plan` in CI
    // catches broken doc comments.
    const strict = app.options.getValue("treatWarningsAsErrors");
    const failOnWarnings = (step: string) => {
      if (app.logger.hasErrors()) throw new Error(`TypeDoc reported errors ${step}, see above`);
      if (strict && app.logger.hasWarnings()) {
        throw new Error(`TypeDoc reported warnings ${step} (treatWarningsAsErrors), see above`);
      }
    };
    const project = await app.convert();
    if (!project) throw new Error(`TypeDoc failed to convert the project (${options.options})`);
    failOnWarnings("while converting");
    const before = app.logger.warningCount;
    app.validate(project);
    failOnWarnings("while validating");
    if (
      app.options.getValue("treatValidationWarningsAsErrors") &&
      (app.logger.warningCount !== before || app.logger.validationWarningCount !== 0)
    ) {
      throw new Error(
        "TypeDoc reported warnings while validating (treatValidationWarningsAsErrors), see above",
      );
    }
    await app.generateOutputs(project);
    failOnWarnings("while rendering");

    const pages = (await readMarkdownPages(out)).map((page): Page => {
      const files = sources.get(page.path);
      return files ? { ...page, sources: files } : page;
    });
    return { out, pages };
  } catch (error) {
    if (tempOut) await rm(out, { recursive: true, force: true });
    throw error;
  }
}
