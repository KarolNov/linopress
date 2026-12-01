import type { ManifestEntries, ManifestEntry } from "./manifest.ts";
import type { DocNode } from "./model.ts";
import { plan } from "./plan.ts";
import { renderDoc } from "./render.ts";
import type { DocumentTarget, UpdateDocInput } from "./target.ts";
import type { MarkdownTransform } from "./transforms.ts";

/** Body written in pass 1, replaced in pass 2 once every doc has a URL. */
export const PLACEHOLDER_CONTENT = "_Generating…_";

export type ApplyEvent =
  | {
      readonly kind: "created" | "updated" | "moved" | "archived";
      readonly path: string;
      readonly url: string;
    }
  | { readonly kind: "unchanged"; readonly path: string; readonly url: string };

export interface ApplyOptions {
  readonly nodes: readonly DocNode[];
  /** Current entries for the target's container; not mutated. */
  readonly entries: ManifestEntries;
  readonly target: DocumentTarget;
  readonly footer?: (node: DocNode) => string;
  /** Markdown clean-up before link rewriting. Defaults to `defaultTransforms`. */
  readonly transforms?: readonly MarkdownTransform[];
  /**
   * Called with the up-to-date entries after every successful mutation, so a crash halfway
   * never orphans docs the manifest doesn't know about.
   */
  readonly onEntriesChange?: (entries: ManifestEntries) => Promise<void> | void;
  readonly onEvent?: (event: ApplyEvent) => void;
}

export interface ApplyResult {
  readonly entries: ManifestEntries;
  readonly events: readonly ApplyEvent[];
}

/**
 * Syncs `nodes` into `target`.
 *
 * 1. **Ensure:** create every missing doc (parents first) with a placeholder body, so every
 *    page has a URL.
 * 2. **Write:** render every doc with links rewritten to those URLs; update the ones whose
 *    hash, title or position changed.
 * 3. **Archive** docs that are no longer produced (children first). Never hard-deletes.
 */
export async function apply(options: ApplyOptions): Promise<ApplyResult> {
  const { nodes, target } = options;
  const entries: Record<string, ManifestEntry> = { ...options.entries };
  const events: ApplyEvent[] = [];
  const emit = async (event: ApplyEvent, changed: boolean) => {
    events.push(event);
    options.onEvent?.(event);
    if (changed) await options.onEntriesChange?.({ ...entries });
  };
  const idOf = (path: string | null): string | null => {
    if (path === null) return null;
    const entry = entries[path];
    if (!entry) throw new Error(`Parent "${path}" has no document yet`);
    return entry.id;
  };

  const initial = plan(nodes, entries);

  // Pass 1: ensure every doc exists.
  for (const action of initial.actions) {
    if (action.kind !== "create") continue;
    const doc = await target.create({
      title: action.title,
      content: PLACEHOLDER_CONTENT,
      parentId: idOf(action.parentPath),
      sortOrder: action.sortOrder,
    });
    entries[action.path] = {
      id: doc.id,
      url: doc.url,
      title: action.title,
      parentPath: action.parentPath,
      sortOrder: action.sortOrder,
      hash: null,
    };
    await emit({ kind: "created", path: action.path, url: doc.url }, true);
  }

  // Pass 2: write content and positions.
  const produced = new Set(nodes.map((n) => n.path));
  const urlFor = (path: string) => (produced.has(path) ? entries[path]?.url : undefined);
  for (const node of nodes) {
    const entry = entries[node.path];
    if (!entry) throw new Error(`Doc for "${node.path}" was not created`);
    const rendered = renderDoc(node, {
      urlFor,
      ...(options.footer && { footer: options.footer }),
      ...(options.transforms && { transforms: options.transforms }),
    });

    const contentChanged = entry.hash !== rendered.hash;
    const titleChanged = entry.title !== node.title;
    const moved = entry.parentPath !== node.parentPath || entry.sortOrder !== node.sortOrder;
    if (!contentChanged && !titleChanged && !moved) {
      await emit({ kind: "unchanged", path: node.path, url: entry.url }, false);
      continue;
    }

    const input: UpdateDocInput = {
      ...(contentChanged && { content: rendered.content }),
      ...(titleChanged && { title: node.title }),
      ...(moved && { position: { parentId: idOf(node.parentPath), sortOrder: node.sortOrder } }),
    };
    await target.update(entry.id, input);
    entries[node.path] = {
      ...entry,
      title: node.title,
      parentPath: node.parentPath,
      sortOrder: node.sortOrder,
      hash: rendered.hash,
    };
    const kind = contentChanged || titleChanged ? "updated" : "moved";
    await emit({ kind, path: node.path, url: entry.url }, true);
  }

  // Pass 3: archive what's gone.
  for (const action of initial.actions) {
    if (action.kind !== "archive") continue;
    await target.archive(action.id);
    delete entries[action.path];
    await emit({ kind: "archived", path: action.path, url: action.url }, true);
  }

  return { entries, events };
}
