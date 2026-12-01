import { type Asset, type AssetEntries, pendingAssetUrl, uploadedUrl } from "./assets.ts";
import type { ManifestEntries } from "./manifest.ts";
import type { DocNode } from "./model.ts";
import { renderDoc } from "./render.ts";
import type { MarkdownTransform } from "./transforms.ts";

export type Change = "content" | "title" | "parent" | "order";

interface ActionBase {
  readonly path: string;
  readonly title: string;
}

export type PlanAction =
  | (ActionBase & {
      readonly kind: "create";
      readonly parentPath: string | null;
      readonly sortOrder: number;
    })
  | (ActionBase & {
      readonly kind: "update" | "move";
      readonly id: string;
      readonly url: string;
      readonly changes: readonly Change[];
      readonly from: {
        readonly title: string;
        readonly parentPath: string | null;
        readonly sortOrder: number;
      };
      readonly parentPath: string | null;
      readonly sortOrder: number;
    })
  | (ActionBase & { readonly kind: "archive"; readonly id: string; readonly url: string })
  | (ActionBase & { readonly kind: "unchanged"; readonly id: string; readonly url: string });

export type ActionKind = PlanAction["kind"];

export interface Plan {
  /** In execution order: creates (parents first), updates/moves, archives (children first). */
  readonly actions: readonly PlanAction[];
  readonly counts: Readonly<Record<ActionKind, number>>;
  /** page path → edition-relative link targets that don't exist in this edition. */
  readonly unresolvedLinks: Readonly<Record<string, readonly string[]>>;
  /** page path → local images it embeds that don't exist (left as written). */
  readonly missingImages: Readonly<Record<string, readonly string[]>>;
  /** Edition-relative paths of images to upload (new or changed bytes), one per distinct file. */
  readonly uploads: readonly string[];
}

/** The images an edition embeds, and what was uploaded before. */
export interface SyncAssets {
  /** Images that exist, keyed by edition-relative path (see `collectAssets`). */
  readonly files: ReadonlyMap<string, Asset>;
  /** Uploaded assets from the manifest. */
  readonly entries: AssetEntries;
}

export interface PlanOptions {
  readonly footer?: (node: DocNode) => string;
  /** Images to resolve. When omitted, images are left as written and not reported. */
  readonly assets?: SyncAssets;
  /** Markdown clean-up before link rewriting. Defaults to Linear's (`defaultTransforms`). */
  readonly transforms?: readonly MarkdownTransform[];
}

/** URL used in dry runs for docs that don't exist yet. */
export const pendingUrl = (path: string): string => `linopress://pending/${path}`;

/** Depth of a node in its tree; used to order creates (parents first) and archives (children first). */
function depthOf(path: string, parentOf: (path: string) => string | null): number {
  let depth = 0;
  const seen = new Set<string>();
  for (let p = parentOf(path); p !== null && !seen.has(p); p = parentOf(p)) {
    seen.add(p);
    depth++;
  }
  return depth;
}

/**
 * Diffs the desired docs against the manifest. Pure: no I/O, safe for dry runs.
 *
 * - not in the manifest → **create**
 * - content or title hash differs → **update** (may also move)
 * - only parent / sort order differs → **move**
 * - in the manifest but no longer produced → **archive**
 */
export function plan(
  nodes: readonly DocNode[],
  entries: ManifestEntries,
  options: PlanOptions = {},
): Plan {
  const byPath = new Map(nodes.map((n) => [n.path, n]));
  // Only pages still produced resolve; links to pages about to be archived dangle.
  const urlFor = (path: string): string | undefined =>
    byPath.has(path) ? (entries[path]?.url ?? pendingUrl(path)) : undefined;

  const assets = options.assets;
  const assetUrlFor = assets
    ? (path: string): string | undefined => {
        const asset = assets.files.get(path);
        return asset && (uploadedUrl(assets.entries, asset) ?? pendingAssetUrl(asset));
      }
    : undefined;

  const creates: PlanAction[] = [];
  const changes: PlanAction[] = [];
  const unchanged: PlanAction[] = [];
  const unresolvedLinks: Record<string, readonly string[]> = {};
  const missingImages: Record<string, readonly string[]> = {};

  for (const node of nodes) {
    const rendered = renderDoc(node, {
      urlFor,
      ...(assetUrlFor && { assetUrlFor }),
      ...(options.footer && { footer: options.footer }),
      ...(options.transforms && { transforms: options.transforms }),
    });
    if (rendered.unresolvedLinks.length > 0) unresolvedLinks[node.path] = rendered.unresolvedLinks;
    if (rendered.missingImages.length > 0) missingImages[node.path] = rendered.missingImages;

    const entry = entries[node.path];
    if (!entry) {
      creates.push({
        kind: "create",
        path: node.path,
        title: node.title,
        parentPath: node.parentPath,
        sortOrder: node.sortOrder,
      });
      continue;
    }

    const diff: Change[] = [];
    if (entry.hash !== rendered.hash) diff.push("content");
    if (entry.title !== node.title) diff.push("title");
    if (entry.parentPath !== node.parentPath) diff.push("parent");
    if (entry.sortOrder !== node.sortOrder) diff.push("order");

    const base = { path: node.path, title: node.title, id: entry.id, url: entry.url };
    if (diff.length === 0) {
      unchanged.push({ kind: "unchanged", ...base });
      continue;
    }
    changes.push({
      kind: diff.includes("content") || diff.includes("title") ? "update" : "move",
      ...base,
      changes: diff,
      from: { title: entry.title, parentPath: entry.parentPath, sortOrder: entry.sortOrder },
      parentPath: node.parentPath,
      sortOrder: node.sortOrder,
    });
  }

  const nodeParent = (p: string) => byPath.get(p)?.parentPath ?? null;
  const entryParent = (p: string) => entries[p]?.parentPath ?? null;
  creates.sort((a, b) => depthOf(a.path, nodeParent) - depthOf(b.path, nodeParent));

  const archives: PlanAction[] = Object.entries(entries)
    .filter(([path]) => !byPath.has(path))
    .map(
      ([path, e]): PlanAction => ({ kind: "archive", path, title: e.title, id: e.id, url: e.url }),
    )
    .sort((a, b) => depthOf(b.path, entryParent) - depthOf(a.path, entryParent));

  const actions = [...creates, ...changes, ...archives, ...unchanged];
  const counts: Record<ActionKind, number> = {
    create: 0,
    update: 0,
    move: 0,
    archive: 0,
    unchanged: 0,
  };
  for (const a of actions) counts[a.kind]++;

  return { actions, counts, unresolvedLinks, missingImages, uploads: pendingUploads(assets) };
}

/** Assets with no uploaded copy, one per distinct content hash. */
export function pendingUploads(assets: SyncAssets | undefined): string[] {
  if (!assets) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const asset of [...assets.files.values()].sort((a, b) => (a.path < b.path ? -1 : 1))) {
    if (seen.has(asset.hash) || uploadedUrl(assets.entries, asset) !== undefined) continue;
    seen.add(asset.hash);
    out.push(asset.path);
  }
  return out;
}

/** True when applying the plan would change nothing. */
export function isEmptyPlan(p: Plan): boolean {
  return p.uploads.length === 0 && p.actions.every((a) => a.kind === "unchanged");
}
