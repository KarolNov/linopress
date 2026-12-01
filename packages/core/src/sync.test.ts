import { describe, expect, it } from "vitest";
import { apply, PLACEHOLDER_CONTENT } from "./apply.ts";
import { formatPlan } from "./format.ts";
import { layoutPages } from "./layout.ts";
import type { ManifestEntries } from "./manifest.ts";
import type { LayoutMode, Page } from "./model.ts";
import { isEmptyPlan, plan } from "./plan.ts";
import { FakeTarget } from "./testing.ts";

const basePages: Page[] = [
  {
    path: "README.md",
    title: "acme",
    content: "# Index\n\n- [client](client.md)\n- [money](money.md)\n",
  },
  { path: "client.md", title: "client", content: "Uses [Money](money.md#money).\n" },
  { path: "money.md", title: "money", content: "Money stuff.\n" },
  {
    path: "internal/retry.md",
    title: "internal/retry",
    content: "Back to [client](../client.md).\n",
  },
];

const layout = (pages: Page[], mode: LayoutMode = "nested") =>
  layoutPages(pages, { mode, rootTitle: "API" });

async function sync(
  target: FakeTarget,
  pages: Page[],
  entries: ManifestEntries,
  mode: LayoutMode = "nested",
) {
  return apply({ nodes: layout(pages, mode), entries, target });
}

describe("plan", () => {
  it("creates everything on first run, parents first", () => {
    const p = plan(layout(basePages), {});
    expect(p.counts).toMatchObject({ create: 4, update: 0, archive: 0 });
    expect(p.actions[0]).toMatchObject({ kind: "create", path: "README.md", parentPath: null });
    expect(
      p.actions.slice(1).every((a) => a.kind === "create" && a.parentPath === "README.md"),
    ).toBe(true);
  });

  it("is empty right after a sync", async () => {
    const { entries } = await sync(new FakeTarget(), basePages, {});
    expect(isEmptyPlan(plan(layout(basePages), entries))).toBe(true);
  });

  it("classifies content, title, move and archive changes", async () => {
    const { entries } = await sync(new FakeTarget(), basePages, {});
    const next: Page[] = [
      basePages[0] as Page,
      { path: "client.md", title: "client", content: "Changed.\n" },
      {
        path: "internal/retry.md",
        title: "retry (internal)",
        content: "Back to [client](../client.md).\n",
      },
      { path: "a-first.md", title: "a-first", content: "new\n" },
    ];
    const p = plan(layout(next), entries);
    const byPath = Object.fromEntries(p.actions.map((a) => [a.path, a]));
    expect(byPath["a-first.md"]).toMatchObject({ kind: "create" });
    expect(byPath["client.md"]).toMatchObject({ kind: "update", changes: ["content", "order"] });
    expect(byPath["internal/retry.md"]).toMatchObject({
      kind: "update",
      changes: ["title", "order"],
    });
    expect(byPath["money.md"]).toMatchObject({ kind: "archive" });
    // README links to money.md, which is going away: the link is no longer rewritten, so README changes.
    expect(byPath["README.md"]).toMatchObject({ kind: "update", changes: ["content"] });
    expect(p.unresolvedLinks["README.md"]).toEqual(["money.md"]);
    expect(formatPlan(p)).toContain(
      "1 to create, 3 to update, 0 to move, 1 to archive, 0 unchanged",
    );
  });

  it("marks pages linking to a new page as updated (their links will change)", async () => {
    const { entries } = await sync(new FakeTarget(), basePages, {});
    const next = basePages.map((p) =>
      p.path === "money.md"
        ? p
        : p.path === "client.md"
          ? { ...p, content: `${p.content}[n](new.md)\n` }
          : p,
    );
    next.push({ path: "new.md", title: "new", content: "x" });
    const kinds = Object.fromEntries(
      plan(layout(next), entries).actions.map((a) => [a.path, a.kind]),
    );
    // new.md sorts after money.md, so money.md keeps its position and is untouched.
    expect(kinds).toMatchObject({
      "new.md": "create",
      "client.md": "update",
      "money.md": "unchanged",
    });
  });
});

describe("apply", () => {
  it("nested: creates the index as root and pages as its children, with links rewritten", async () => {
    const target = new FakeTarget();
    const { entries } = await sync(target, basePages, {});
    const root = target.live().find((d) => d.title === "API");
    expect(root?.parentId).toBeNull();
    const children = target.live().filter((d) => d.parentId === root?.id);
    expect(children.map((d) => [d.title, d.sortOrder])).toEqual([
      ["client", 1],
      ["internal/retry", 2],
      ["money", 3],
    ]);
    const client = target.docs.get(entries["client.md"]?.id ?? "");
    expect(client?.content).toBe(`Uses [Money](${entries["money.md"]?.url}).\n`);
    expect(target.live().some((d) => d.content === PLACEHOLDER_CONTENT)).toBe(false);
  });

  it("flat: all docs top-level with prefixed titles and sortOrder", async () => {
    const target = new FakeTarget();
    await sync(target, basePages, {}, "flat");
    expect(target.live().map((d) => [d.title, d.parentId, d.sortOrder])).toEqual([
      ["API", null, 0],
      ["API · client", null, 1],
      ["API · internal/retry", null, 2],
      ["API · money", null, 3],
    ]);
  });

  it("is idempotent: a second run makes no calls", async () => {
    const target = new FakeTarget();
    const { entries } = await sync(target, basePages, {});
    const before = target.calls.length;
    const second = await sync(target, basePages, entries);
    expect(target.calls.length).toBe(before);
    expect(second.events.every((e) => e.kind === "unchanged")).toBe(true);
  });

  it("updates only pages whose content changed", async () => {
    const target = new FakeTarget();
    const { entries } = await sync(target, basePages, {});
    target.calls.length = 0;
    const next = basePages.map((p) =>
      p.path === "money.md" ? { ...p, content: "New money.\n" } : p,
    );
    await sync(target, next, entries);
    expect(target.calls).toEqual([
      { op: "update", id: entries["money.md"]?.id, input: { content: "New money.\n" } },
    ]);
  });

  it("archives removed pages and never deletes", async () => {
    const target = new FakeTarget();
    const { entries } = await sync(target, basePages, {});
    const moneyId = entries["money.md"]?.id ?? "";
    const result = await sync(
      target,
      basePages.filter((p) => p.path !== "money.md"),
      entries,
    );
    expect(target.docs.get(moneyId)?.archived).toBe(true);
    expect(result.entries["money.md"]).toBeUndefined();
    // client.md linked to money.md; the link must not point at the archived doc.
    expect(target.docs.get(entries["client.md"]?.id ?? "")?.content).toBe(
      "Uses [Money](money.md#money).\n",
    );
    expect(target.calls.filter((c) => c.op === "archive")).toEqual([
      { op: "archive", id: moneyId },
    ]);
  });

  it("switching nested → flat moves children to top level and retitles them", async () => {
    const target = new FakeTarget();
    const { entries } = await sync(target, basePages, {});
    const createsBefore = target.calls.filter((c) => c.op === "create").length;
    await sync(target, basePages, entries, "flat");
    expect(target.calls.filter((c) => c.op === "create").length).toBe(createsBefore);
    expect(target.live().every((d) => d.parentId === null)).toBe(true);
    expect(target.live().map((d) => d.title)).toContain("API · client");
  });

  it("reports entries after every mutation so a crash never orphans docs", async () => {
    const target = new FakeTarget();
    const snapshots: number[] = [];
    let failOn = 3;
    const failing = Object.assign(Object.create(target) as FakeTarget, {
      create: async (input: Parameters<FakeTarget["create"]>[0]) => {
        if (--failOn === 0) throw new Error("network down");
        return target.create(input);
      },
    });
    let saved: ManifestEntries = {};
    await expect(
      apply({
        nodes: layout(basePages),
        entries: {},
        target: failing,
        onEntriesChange: (e) => {
          saved = e;
          snapshots.push(Object.keys(e).length);
        },
      }),
    ).rejects.toThrow("network down");
    expect(snapshots).toEqual([1, 2]);
    // Resuming from the saved entries creates only the missing docs.
    target.calls.length = 0;
    await sync(target, basePages, saved);
    expect(target.calls.filter((c) => c.op === "create")).toHaveLength(2);
    expect(target.live()).toHaveLength(4);
  });

  it("emits one event per new doc", async () => {
    const { events } = await sync(new FakeTarget(), basePages, {});
    expect(events.map((e) => e.kind)).toEqual(["created", "created", "created", "created"]);
  });

  it("re-creates docs archived outside Linopress and re-parents their children", async () => {
    const target = new FakeTarget();
    const { entries } = await sync(target, basePages, {});
    const rootId = entries["README.md"]?.id ?? "";
    await target.archive(rootId);
    const next = basePages.map((p) =>
      p.path === "README.md" ? { ...p, content: `${p.content}more\n` } : p,
    );
    const result = await sync(target, next, entries);
    const newRoot = result.entries["README.md"]?.id;
    expect(newRoot).not.toBe(rootId);
    expect(target.live().filter((d) => d.parentId === newRoot)).toHaveLength(3);
  });

  it("treats archiving an already-archived doc as done", async () => {
    const target = new FakeTarget();
    const { entries } = await sync(target, basePages, {});
    await target.archive(entries["money.md"]?.id ?? "");
    const result = await sync(
      target,
      basePages.filter((p) => p.path !== "money.md"),
      entries,
    );
    expect(result.entries["money.md"]).toBeUndefined();
  });

  it("footer is appended but not hashed", async () => {
    const target = new FakeTarget();
    const nodes = layout(basePages);
    const first = await apply({ nodes, entries: {}, target, footer: () => "_sha aaa_" });
    expect(target.docs.get(first.entries["money.md"]?.id ?? "")?.content).toBe(
      "Money stuff.\n\n_sha aaa_",
    );
    target.calls.length = 0;
    await apply({ nodes, entries: first.entries, target, footer: () => "_sha bbb_" });
    expect(target.calls).toEqual([]);
  });
});
