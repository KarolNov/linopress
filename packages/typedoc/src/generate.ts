import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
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
}

export interface GenerateResult {
  readonly out: string;
  readonly pages: Page[];
}

/** Resolves a plugin from this package first, so it works even when it isn't hoisted. */
function resolvePlugin(name: string): string {
  try {
    return fileURLToPath(import.meta.resolve(name));
  } catch {
    return name;
  }
}

/**
 * Runs TypeDoc with typedoc-plugin-markdown and reads the result as pages.
 * `typedoc` and `typedoc-plugin-markdown` are peer dependencies, loaded lazily.
 */
export async function generateMarkdown(options: GenerateOptions): Promise<GenerateResult> {
  const typedoc = await import("typedoc").catch(() => {
    throw new Error("The TypeDoc source needs `typedoc` and `typedoc-plugin-markdown` installed");
  });
  const out = resolve(options.out ?? (await mkdtemp(join(tmpdir(), "linopress-"))));

  const app = await typedoc.Application.bootstrapWithPlugins(
    {
      options: resolve(options.options),
      plugin: [resolvePlugin("typedoc-plugin-markdown")],
      ...options.overrides,
      out,
    },
    [new typedoc.TypeDocReader(), new typedoc.TSConfigReader()],
  );
  const project = await app.convert();
  if (!project) throw new Error(`TypeDoc failed to convert the project (${options.options})`);
  await app.generateOutputs(project);
  if (app.logger.hasErrors()) throw new Error("TypeDoc reported errors, see above");

  return { out, pages: await readMarkdownPages(out) };
}
