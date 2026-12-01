import type { Plan, PlanAction } from "./plan.ts";

const SYMBOL: Record<PlanAction["kind"], string> = {
  create: "+",
  update: "~",
  move: ">",
  archive: "-",
  unchanged: "=",
};

function where(parentPath: string | null, sortOrder: number): string {
  return `${parentPath ?? "(top level)"} #${sortOrder}`;
}

function detail(action: PlanAction): string {
  switch (action.kind) {
    case "create":
      return `under ${where(action.parentPath, action.sortOrder)}`;
    case "update":
    case "move": {
      const parts: string[] = [];
      if (action.changes.includes("content")) parts.push("content");
      if (action.changes.includes("title")) parts.push(`title "${action.from.title}"`);
      if (action.changes.includes("parent") || action.changes.includes("order")) {
        parts.push(
          `${where(action.from.parentPath, action.from.sortOrder)} → ${where(action.parentPath, action.sortOrder)}`,
        );
      }
      return parts.join(", ");
    }
    case "archive":
    case "unchanged":
      return action.url;
  }
}

export interface FormatPlanOptions {
  /** Include unchanged docs. Defaults to `false`. */
  readonly verbose?: boolean;
}

/** Human-readable plan, one line per action, terraform-style. */
export function formatPlan(p: Plan, options: FormatPlanOptions = {}): string {
  const { create, update, move, archive, unchanged } = p.counts;
  const lines = [
    `${create} to create, ${update} to update, ${move} to move, ${archive} to archive, ${unchanged} unchanged`,
  ];
  const shown = p.actions.filter((a) => options.verbose || a.kind !== "unchanged");
  if (shown.length > 0) lines.push("");
  const titleWidth = Math.max(0, ...shown.map((a) => a.title.length));
  const pathWidth = Math.max(0, ...shown.map((a) => a.path.length + 2));
  for (const a of shown) {
    const title = a.title.padEnd(titleWidth);
    const path = `(${a.path})`.padEnd(pathWidth);
    lines.push(`  ${SYMBOL[a.kind]} ${a.kind.padEnd(9)} ${title}  ${path}  ${detail(a)}`);
  }
  if (p.uploads.length > 0) {
    lines.push("", `Images to upload (${p.uploads.length}):`);
    for (const path of p.uploads) lines.push(`  ↑ ${path}`);
  }
  const unresolved = Object.entries(p.unresolvedLinks);
  if (unresolved.length > 0) {
    lines.push("", "Unresolved links (left as-is):");
    for (const [path, targets] of unresolved) lines.push(`  ${path} → ${targets.join(", ")}`);
  }
  const missing = Object.entries(p.missingImages);
  if (missing.length > 0) {
    lines.push("", "Missing images and files (left as-is):");
    for (const [path, images] of missing) lines.push(`  ${path} → ${images.join(", ")}`);
  }
  return lines.join("\n");
}
