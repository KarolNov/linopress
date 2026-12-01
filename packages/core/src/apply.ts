import { type AssetEntries, uploadedUrl } from "./assets.ts";
import type { ManifestEntries, ManifestEntry } from "./manifest.ts";
import type { DocNode } from "./model.ts";
import { pendingUploads, plan, type SyncAssets } from "./plan.ts";
import { renderDoc } from "./render.ts";
import { DocNotFoundError, type DocumentTarget, type UpdateDocInput } from "./target.ts";
import type { MarkdownTransform } from "./transforms.ts";

/** Body written in pass 1, replaced in pass 2 once every doc has a URL. */
export const PLACEHOLDER_CONTENT = "_Generating…_";

export type ApplyEvent =
  | {
      readonly kind: "created" | "updated" | "moved" | "archived" | "uploaded";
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
  /** Markdown clean-up before link rewriting. Defaults to Linear's (`defaultTransforms`). */
  readonly transforms?: readonly MarkdownTransform[];
  /**
   * Images the docs embed, and the manifest's uploaded assets. New or changed files are uploaded
   * through `target.uploadAsset`. When omitted, images are left as written.
   */
  readonly assets?: SyncAssets;
  /**
   * Called with the up-to-date asset entries after every upload, and once at the end when entries
   * for images no longer embedded are dropped.
   */
  readonly onAssetEntriesChange?: (entries: AssetEntries) => Promise<void> | void;
  /**
   * Called with the up-to-date entries after every successful mutation, so a run that stops
   * halfway can resume from what was saved. A doc can still be orphaned if the process dies
   * after the target created it but before this callback persisted the entry (or if this
   * callback throws); the next run then creates a duplicate.
   */
  readonly onEntriesChange?: (entries: ManifestEntries) => Promise<void> | void;
  readonly onEvent?: (event: ApplyEvent) => void;
}

export interface ApplyResult {
  readonly entries: ManifestEntries;
  /** Asset entries for exactly the images the docs embed (empty when `assets` was omitted). */
  readonly assets: AssetEntries;
  readonly events: readonly ApplyEvent[];
}

/**
 * Syncs `nodes` into `target`.
 *
 * 0. **Upload** images whose bytes weren't uploaded before, so a failed upload changes no doc.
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
  /** Records `event` (if any) and, when `changed`, reports the entries. */
  const emit = async (event: ApplyEvent | null, changed: boolean) => {
    if (event) {
      events.push(event);
      options.onEvent?.(event);
    }
    if (changed) await options.onEntriesChange?.({ ...entries });
  };
  const idOf = (path: string | null): string | null => {
    if (path === null) return null;
    const entry = entries[path];
    if (!entry) throw new Error(`Parent "${path}" has no document yet`);
    return entry.id;
  };

  const initial = plan(nodes, entries);

  // Pass 0: upload new or changed images.
  let assetEntries: AssetEntries = { ...options.assets?.entries };
  if (options.assets) {
    const { files } = options.assets;
    for (const path of pendingUploads(options.assets)) {
      const asset = files.get(path);
      if (!asset) continue;
      if (!target.uploadAsset) throw new Error(`Target can't upload assets (needed for "${path}")`);
      const url = await target.uploadAsset(asset);
      assetEntries[path] = { hash: asset.hash, url };
      await emit({ kind: "uploaded", path, url }, false);
      await options.onAssetEntriesChange?.({ ...assetEntries });
    }
    // Every embedded image now has an uploaded copy; point each path at it.
    const resolved: AssetEntries = {};
    for (const asset of files.values()) {
      const url = uploadedUrl(assetEntries, asset);
      if (url !== undefined) resolved[asset.path] = { hash: asset.hash, url };
    }
    assetEntries = resolved;
  }
  const assetUrlFor = options.assets
    ? (path: string): string | undefined => assetEntries[path]?.url
    : undefined;

  // Pass 1: ensure every doc exists.
  const created = new Set<string>();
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
    created.add(action.path);
    await emit({ kind: "created", path: action.path, url: doc.url }, true);
  }

  // Pass 2: write content and positions.
  const produced = new Set(nodes.map((n) => n.path));
  const urlFor = (path: string) => (produced.has(path) ? entries[path]?.url : undefined);
  // Docs re-created in this pass because they were gone from the target (new id).
  const recreated = new Set<string>();
  for (const node of nodes) {
    const entry = entries[node.path];
    if (!entry) throw new Error(`Doc for "${node.path}" was not created`);
    const rendered = renderDoc(node, {
      urlFor,
      ...(assetUrlFor && { assetUrlFor }),
      ...(options.footer && { footer: options.footer }),
      ...(options.transforms && { transforms: options.transforms }),
    });

    const contentChanged = entry.hash !== rendered.hash;
    const titleChanged = entry.title !== node.title;
    const moved =
      entry.parentPath !== node.parentPath ||
      entry.sortOrder !== node.sortOrder ||
      (node.parentPath !== null && recreated.has(node.parentPath));
    if (!contentChanged && !titleChanged && !moved) {
      await emit({ kind: "unchanged", path: node.path, url: entry.url }, false);
      continue;
    }

    const input: UpdateDocInput = {
      ...(contentChanged && { content: rendered.content }),
      ...(titleChanged && { title: node.title }),
      ...(moved && { position: { parentId: idOf(node.parentPath), sortOrder: node.sortOrder } }),
    };
    try {
      await target.update(entry.id, input);
    } catch (error) {
      if (!(error instanceof DocNotFoundError)) throw error;
      // Deleted or archived outside Linopress: re-create it. Docs already written in this pass
      // still link to the old URL; their hashes change, so the next run fixes those links.
      const doc = await target.create({
        title: node.title,
        content: rendered.content,
        parentId: idOf(node.parentPath),
        sortOrder: node.sortOrder,
      });
      entries[node.path] = {
        id: doc.id,
        url: doc.url,
        title: node.title,
        parentPath: node.parentPath,
        sortOrder: node.sortOrder,
        hash: rendered.hash,
      };
      recreated.add(node.path);
      await emit({ kind: "created", path: node.path, url: doc.url }, true);
      continue;
    }
    entries[node.path] = {
      ...entry,
      title: node.title,
      parentPath: node.parentPath,
      sortOrder: node.sortOrder,
      hash: rendered.hash,
    };
    const kind = contentChanged || titleChanged ? "updated" : "moved";
    // A doc created in pass 1 already got its "created" event; filling in its body isn't news.
    await emit(created.has(node.path) ? null : { kind, path: node.path, url: entry.url }, true);
  }

  // Pass 3: archive what's gone.
  for (const action of initial.actions) {
    if (action.kind !== "archive") continue;
    try {
      await target.archive(action.id);
    } catch (error) {
      // Already archived or deleted (e.g. a previous run stopped before saving): nothing to do.
      if (!(error instanceof DocNotFoundError)) throw error;
    }
    delete entries[action.path];
    await emit({ kind: "archived", path: action.path, url: action.url }, true);
  }

  if (options.assets) await options.onAssetEntriesChange?.({ ...assetEntries });
  return { entries, events, assets: options.assets ? assetEntries : {} };
}
