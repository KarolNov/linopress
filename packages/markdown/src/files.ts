import { mkdir, readdir, readFile, rename, rmdir, unlink, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import type { OutputFile } from "./render.ts";

/**
 * The file in the output folder that lists what Linopress wrote there. Only those files are ever
 * deleted; anything else in the folder (a VitePress config, hand-written guides) is left alone.
 */
export const RECORD_FILE = ".linopress.json";

export type FileActionKind = "create" | "update" | "delete" | "unchanged";

export interface FileAction {
  readonly kind: FileActionKind;
  readonly path: string;
  /**
   * `update` only: the file exists but Linopress didn't write it (it isn't in the record), so a
   * hand-written file would be replaced. `applyFiles` refuses this unless `force` is set.
   */
  readonly adopted?: boolean;
}

export interface FilePlan {
  /** Creates and updates in output order, then deletes, then unchanged files. */
  readonly actions: readonly FileAction[];
  readonly counts: Readonly<Record<FileActionKind, number>>;
  /** The record after applying: every file the edition writes. */
  readonly owned: readonly string[];
}

/** What's in the output folder now, as far as the plan needs to know. */
export interface OutputState {
  /** Files listed in the record (written by an earlier run). */
  readonly owned: readonly string[];
  /** Current bytes of the files the plan looked at; missing files are absent. */
  readonly existing: ReadonlyMap<string, Uint8Array>;
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

/**
 * Diffs the files an edition writes against the output folder. Pure.
 *
 * - not on disk → **create**; different bytes on disk → **update**; same bytes → **unchanged**.
 *   Compared with the disk, not a stored hash, so a file edited by hand is put back.
 * - in the record, no longer written, still on disk → **delete**.
 */
export function planFiles(files: readonly OutputFile[], state: OutputState): FilePlan {
  const owned = new Set(state.owned);
  const wanted = new Set<string>();
  const writes: FileAction[] = [];
  const unchanged: FileAction[] = [];
  for (const file of files) {
    if (wanted.has(file.path)) throw new Error(`Two output files at "${file.path}"`);
    wanted.add(file.path);
    const current = state.existing.get(file.path);
    if (current === undefined) writes.push({ kind: "create", path: file.path });
    else if (sameBytes(current, file.data)) unchanged.push({ kind: "unchanged", path: file.path });
    else
      writes.push({
        kind: "update",
        path: file.path,
        ...(!owned.has(file.path) && { adopted: true }),
      });
  }
  const deletes: FileAction[] = [...owned]
    .filter((path) => !wanted.has(path) && state.existing.has(path))
    .sort()
    .map((path) => ({ kind: "delete", path }));

  const actions = [...writes, ...deletes, ...unchanged];
  const counts: Record<FileActionKind, number> = { create: 0, update: 0, delete: 0, unchanged: 0 };
  for (const a of actions) counts[a.kind]++;
  return { actions, counts, owned: files.map((f) => f.path) };
}

/** True when applying the plan would write or delete nothing. */
export function isEmptyFilePlan(p: FilePlan): boolean {
  return p.actions.every((a) => a.kind === "unchanged");
}

/**
 * Absolute path of an edition-relative `path` inside `out`. Throws for paths that would land
 * outside it (a tampered record must not make Linopress delete files elsewhere).
 */
export function outputPath(out: string, path: string): string {
  const full = resolve(out, ...path.split("/"));
  const rel = relative(out, full);
  if (!rel || rel.startsWith("..") || isAbsolute(rel) || path === RECORD_FILE) {
    throw new Error(`Refusing to touch "${path}": not a file inside ${out}`);
  }
  return full;
}

async function readIfFile(path: string): Promise<Uint8Array | undefined> {
  try {
    return await readFile(path);
  } catch (error) {
    const code = (error as { code?: unknown }).code;
    if (code === "ENOENT" || code === "EISDIR" || code === "ENOTDIR") return undefined;
    throw error;
  }
}

/** Reads the record; an empty list when there is none yet. */
export async function readRecord(out: string): Promise<string[]> {
  const raw = await readIfFile(join(out, RECORD_FILE));
  if (raw === undefined) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(raw));
  } catch (error) {
    throw new Error(`${join(out, RECORD_FILE)} isn't valid JSON`, { cause: error });
  }
  const files = (parsed as { files?: unknown } | null)?.files;
  if (!Array.isArray(files) || !files.every((f) => typeof f === "string")) {
    throw new Error(`${join(out, RECORD_FILE)} needs a "files" array of paths`);
  }
  for (const path of files) outputPath(out, path);
  return files;
}

/** Reads the record and the current bytes of every file `files` writes or the record lists. */
export async function readOutputState(
  out: string,
  files: readonly OutputFile[],
): Promise<OutputState> {
  const owned = await readRecord(out);
  const existing = new Map<string, Uint8Array>();
  for (const path of new Set([...files.map((f) => f.path), ...owned])) {
    const data = await readIfFile(outputPath(out, path));
    if (data !== undefined) existing.set(path, data);
  }
  return { owned, existing };
}

async function writeRecord(out: string, files: readonly string[]): Promise<void> {
  const body = {
    $comment: "Files Linopress wrote here. It deletes only these, when their pages go away.",
    files: [...new Set(files)].sort(),
  };
  const path = join(out, RECORD_FILE);
  await writeFile(`${path}.tmp`, `${JSON.stringify(body, null, 2)}\n`);
  await rename(`${path}.tmp`, path);
}

/** Removes `dir` and its parents up to (not including) `out` while they are empty. */
async function pruneEmptyDirs(out: string, dir: string): Promise<void> {
  for (let d = dir; relative(out, d) && !relative(out, d).startsWith(".."); d = dirname(d)) {
    if ((await readdir(d)).length > 0) return;
    await rmdir(d);
  }
}

export type FileEvent = { readonly kind: "created" | "updated" | "deleted"; readonly path: string };

export interface ApplyFilesOptions {
  /** The output folder. Created if missing. */
  readonly out: string;
  readonly files: readonly OutputFile[];
  /** The plan to carry out, from `planFiles` over `readOutputState(out, files)`. */
  readonly plan: FilePlan;
  /** The record the plan was made from (`OutputState.owned`). */
  readonly owned: readonly string[];
  /**
   * Replace files Linopress didn't write (`adopted` updates) and take them over. Without it,
   * `applyFiles` throws before writing anything when the plan has any.
   */
  readonly force?: boolean;
  readonly onEvent?: (event: FileEvent) => void;
}

/** Paths of files the plan would replace although Linopress didn't write them. */
export function adoptedPaths(p: FilePlan): string[] {
  return p.actions.filter((a) => a.adopted).map((a) => a.path);
}

/**
 * Writes created and updated files, deletes files of removed pages (and directories that become
 * empty), and updates the record. The record is widened before the first write, so a run that
 * stops halfway still knows which files are its own.
 */
export async function applyFiles(options: ApplyFilesOptions): Promise<void> {
  const { out, plan } = options;
  const byPath = new Map(options.files.map((f) => [f.path, f]));
  const adopted = adoptedPaths(plan);
  if (adopted.length > 0 && !options.force) {
    throw new Error(
      `Refusing to replace files Linopress didn't write: ${adopted.join(", ")} (pass force to replace them)`,
    );
  }
  await mkdir(out, { recursive: true });
  await writeRecord(out, [...options.owned, ...plan.owned]);
  for (const action of plan.actions) {
    if (action.kind !== "create" && action.kind !== "update") continue;
    const file = byPath.get(action.path);
    if (!file) throw new Error(`Plan writes "${action.path}", which isn't an output file`);
    const full = outputPath(out, action.path);
    await mkdir(dirname(full), { recursive: true });
    await writeFile(full, file.data);
    options.onEvent?.({
      kind: action.kind === "create" ? "created" : "updated",
      path: action.path,
    });
  }
  for (const action of plan.actions) {
    if (action.kind !== "delete") continue;
    const full = outputPath(out, action.path);
    try {
      await unlink(full);
    } catch (error) {
      if ((error as { code?: unknown }).code !== "ENOENT") throw error;
    }
    await pruneEmptyDirs(out, dirname(full));
    options.onEvent?.({ kind: "deleted", path: action.path });
  }
  await writeRecord(out, plan.owned);
}

const SYMBOL: Record<FileActionKind, string> = {
  create: "+",
  update: "~",
  delete: "-",
  unchanged: "=",
};

/** Human-readable file plan, one line per file, in the style of `formatPlan`. */
export function formatFilePlan(p: FilePlan, options: { readonly verbose?: boolean } = {}): string {
  const { create, update, delete: del, unchanged } = p.counts;
  const lines = [
    `${create} to create, ${update} to update, ${del} to delete, ${unchanged} unchanged`,
  ];
  const shown = p.actions.filter((a) => options.verbose || a.kind !== "unchanged");
  if (shown.length > 0) lines.push("");
  for (const a of shown) {
    const note = a.adopted
      ? "  (exists, not written by Linopress: push needs --force to replace it)"
      : "";
    lines.push(`  ${SYMBOL[a.kind]} ${a.kind.padEnd(9)} ${a.path}${note}`);
  }
  return lines.join("\n");
}
