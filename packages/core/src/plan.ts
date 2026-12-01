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
}

export interface PlanOptions {
  readonly footer?: (node: DocNode) => string;
  /** Markdown clean-up before link rewriting. Defaults to `defaultTransforms`. */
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

  const creates: PlanAction[] = [];
  const changes: PlanAction[] = [];
  const unchanged: PlanAction[] = [];
  const unresolvedLinks: Record<string, readonly string[]> = {};

  for (const node of nodes) {
    const rendered = renderDoc(node, {
      urlFor,
      ...(options.footer && { footer: options.footer }),
      ...(options.transforms && { transforms: options.transforms }),
    });
    if (rendered.unresolvedLinks.length > 0) unresolvedLinks[node.path] = rendered.unresolvedLinks;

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

  return { actions, counts, unresolvedLinks };
}

/** True when applying the plan would change nothing. */
export function isEmptyPlan(p: Plan): boolean {
  return p.actions.every((a) => a.kind === "unchanged");
}
