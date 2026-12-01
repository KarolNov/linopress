import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parseManifest } from "@linopress/core";
import { FakeTarget } from "@linopress/core/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { run } from "./run.ts";

let cwd: string;
let target: FakeTarget;

beforeEach(async () => {
  cwd = await mkdtemp(join(tmpdir(), "linopress-cli-"));
  target = new FakeTarget();
  await mkdir(join(cwd, "docs", "internal"), { recursive: true });
  await writeFile(join(cwd, "docs", "README.md"), "## Modules\n\n- [client](client.md)\n");
  await writeFile(join(cwd, "docs", "client.md"), "# client\n\nSee [retry](internal/retry.md).\n");
  await writeFile(
    join(cwd, "docs", "internal", "retry.md"),
    "# internal/retry\n\nBack: [client](../client.md)\n",
  );
});
afterEach(() => rm(cwd, { recursive: true, force: true }));

async function cli(args: string, env: Record<string, string> = {}) {
  let stdout = "";
  let stderr = "";
  const code = await run(args.split(" ").filter(Boolean), {
    cwd,
    env,
    stdout: (t) => {
      stdout += t;
    },
    stderr: (t) => {
      stderr += t;
    },
    createTarget: () => target,
  });
  return { code, stdout, stderr };
}

describe("linopress plan", () => {
  it("plans a nested first sync", async () => {
    const { code, stdout } = await cli("plan --dir docs --team T");
    expect(code).toBe(0);
    expect(stdout).toContain("3 pages from docs, nested layout → team:T");
    expect(stdout).toContain("3 to create, 0 to update");
    expect(stdout).toMatch(/\+ create\s+API Reference\s+\(README\.md\)\s+under \(top level\) #0/);
    expect(stdout).toMatch(/\+ create\s+client\s+\(client\.md\)\s+under README\.md #1/);
  });

  it("--flat prefixes titles and keeps docs top-level", async () => {
    const { stdout } = await cli("plan --dir docs --project P --flat --title API");
    expect(stdout).toMatch(/API · client\s+\(client\.md\)\s+under \(top level\) #1/);
  });

  it("works without a container", async () => {
    const { code, stdout } = await cli("plan --dir docs");
    expect(code).toBe(0);
    expect(stdout).toContain("planned against an empty manifest");
  });

  it("reads editions from linopress.config.ts", async () => {
    await writeFile(
      join(cwd, "linopress.config.ts"),
      'export default { editions: { internal: { dir: "docs", title: "Internal API", target: "linear", team: "T" } } };\n',
    );
    const { code, stdout } = await cli("plan internal");
    expect(code).toBe(0);
    expect(stdout).toContain('Edition "internal": 3 pages from docs, nested layout → team:T');
    expect(stdout).toContain("Internal API");
  });
});

describe("edition settings under flag overrides", () => {
  it("keeps the configured flat layout when --team or --project moves the edition", async () => {
    await writeFile(
      join(cwd, "linopress.config.ts"),
      'export default { editions: { e: { dir: "docs", target: "linear", team: "T", layout: "flat" } } };\n',
    );
    expect((await cli("plan e --team T2")).stdout).toContain("flat layout → team:T2");
    expect((await cli("plan e --project P")).stdout).toContain("flat layout → project:P");
  });

  it("Linear keeps README.md as the root when the source has index.md", async () => {
    await rm(join(cwd, "docs", "README.md"));
    await writeFile(join(cwd, "docs", "index.md"), "# Home\n");
    const { stdout } = await cli("plan --dir docs --team T");
    expect(stdout).toMatch(/\+ create\s+API Reference\s+\(README\.md\)\s+under \(top level\)/);
    expect(stdout).toMatch(/\(index\.md\)\s+under README\.md/);
  });
});

describe("linopress push", () => {
  it("--dry-run only plans", async () => {
    const { code, stdout } = await cli("push --dir docs --team T --dry-run");
    expect(code).toBe(0);
    expect(stdout).toContain("3 to create");
    expect(target.calls).toEqual([]);
  });

  it("needs LINEAR_API_KEY", async () => {
    const { code, stderr } = await cli("push --dir docs --team T");
    expect(code).toBe(2);
    expect(stderr).toContain("LINEAR_API_KEY");
  });

  it("syncs, writes the manifest, and is a no-op the second time", async () => {
    const env = { LINEAR_API_KEY: "lin_api_test" };
    expect((await cli("push --dir docs --team T", env)).code).toBe(0);
    expect(target.live()).toHaveLength(3);
    const manifest = parseManifest(await readFile(join(cwd, ".linopress-manifest.json"), "utf8"));
    expect(Object.keys(manifest.containers["team:T"] ?? {})).toEqual([
      "README.md",
      "client.md",
      "internal/retry.md",
    ]);

    const calls = target.calls.length;
    const second = await cli("push --dir docs --team T", env);
    expect(second.stdout).toContain("Up to date.");
    expect(target.calls.length).toBe(calls);

    const plan = await cli("plan --dir docs --team T");
    expect(plan.stdout).toContain("0 to create, 0 to update, 0 to move, 0 to archive, 3 unchanged");
  });
});

describe("images", () => {
  beforeEach(async () => {
    await mkdir(join(cwd, "docs", "_media"));
    await writeFile(join(cwd, "docs", "_media", "flow.png"), "png-v1");
    await writeFile(
      join(cwd, "docs", "client.md"),
      "# client\n\n![Flow](_media/flow.png)\n\n![Gone](_media/gone.png)\n",
    );
  });

  it("plan lists uploads and warns about missing images", async () => {
    const { stdout } = await cli("plan --dir docs --team T");
    expect(stdout).toContain("Images to upload (1):\n  ↑ _media/flow.png");
    expect(stdout).toContain(
      "Missing images and files (left as-is):\n  client.md → _media/gone.png",
    );
  });

  it("push uploads once, records the hash, and a second push uploads nothing", async () => {
    const env = { LINEAR_API_KEY: "lin_api_test" };
    expect((await cli("push --dir docs --team T", env)).code).toBe(0);
    const uploads = () => target.calls.filter((c) => c.op === "upload");
    expect(uploads()).toHaveLength(1);
    const manifest = parseManifest(await readFile(join(cwd, ".linopress-manifest.json"), "utf8"));
    const entry = manifest.assets["team:T"]?.["_media/flow.png"];
    expect(entry?.url).toMatch(/^https:\/\/fake\.test\/upload\//);
    expect(target.live().find((d) => d.title === "client")?.content).toContain(
      `![Flow](${entry?.url})`,
    );

    expect((await cli("push --dir docs --team T", env)).stdout).toContain("Up to date.");
    expect(uploads()).toHaveLength(1);

    await writeFile(join(cwd, "docs", "_media", "flow.png"), "png-v2");
    const plan = await cli("plan --dir docs --team T");
    expect(plan.stdout).toContain("0 to create, 1 to update");
    await cli("push --dir docs --team T", env);
    expect(uploads()).toHaveLength(2);
  });
});

describe("linopress print", () => {
  it("prints rendered docs with the H1 stripped and a footer", async () => {
    const { stdout } = await cli("print --dir docs");
    expect(stdout).toContain('<!-- client.md · "client" · parent: README.md -->');
    expect(stdout).toContain("See [retry](linopress://pending/internal/retry.md).");
    expect(stdout).not.toContain("# client");
    expect(stdout).toContain("_Generated by Linopress from `client.md` (`docs`)");
  });
});

describe("footer links", () => {
  const sh = (dir: string, ...args: string[]) =>
    execFileSync("git", args, { cwd: dir, stdio: ["ignore", "pipe", "ignore"] })
      .toString()
      .trim();
  let remote: string;
  beforeEach(async () => {
    remote = await mkdtemp(join(tmpdir(), "linopress-remote-"));
    sh(remote, "init", "-q", "--bare");
    sh(cwd, "init", "-q");
    sh(cwd, "remote", "add", "origin", remote);
    sh(cwd, "add", ".");
    sh(cwd, "-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "init");
  });
  afterEach(() => rm(remote, { recursive: true, force: true }));
  const withRepository = (repository: string) =>
    writeFile(
      join(cwd, "linopress.config.ts"),
      `export default { repository: "${repository}", editions: { e: { dir: "docs", target: "linear" } } };\n`,
    );

  it("doesn't link a commit that isn't on a remote branch, and says why", async () => {
    await withRepository("acme/billing");
    const { stdout, stderr } = await cli("print e");
    expect(stdout).not.toContain("https://github.com/acme/billing");
    expect(stderr).toContain("isn't on any remote branch");
  });

  it("links the commit once it's pushed", async () => {
    await withRepository("acme/billing");
    sh(cwd, "push", "-q", "origin", "HEAD:refs/heads/main");
    sh(cwd, "fetch", "-q", "origin");
    const sha = sh(cwd, "rev-parse", "HEAD");
    const { stdout, stderr } = await cli("print e");
    expect(stdout).toContain(`(https://github.com/acme/billing/commit/${sha})`);
    expect(stderr).toBe("");
  });

  it("warns when the configured repository isn't recognized", async () => {
    await withRepository("git@github-work:acme/billing.git");
    const { stderr } = await cli("print e");
    expect(stderr).toContain("`repository` in the config");
  });
});

describe("errors", () => {
  it("rejects unknown commands and conflicting containers", async () => {
    expect((await cli("deploy")).code).toBe(2);
    expect((await cli("plan --dir docs --team T --project P")).stderr).toContain(
      "one of --team, --project or --out",
    );
    expect((await cli("plan")).stderr).toContain("No source");
  });
});

describe("markdown target", () => {
  const read = (path: string) => readFile(join(cwd, ...path.split("/")), "utf8");

  it("writes files without a Linear key, then is a no-op, then deletes removed pages", async () => {
    await mkdir(join(cwd, "site"));
    await writeFile(join(cwd, "site", "guide.md"), "hand-written");

    const plan = await cli("plan --dir docs --out site");
    expect(plan.stdout).toContain("3 pages from docs → Markdown files in site");
    expect(plan.stdout).toContain("3 to create, 0 to update, 0 to delete, 0 unchanged");

    const first = await cli("push --dir docs --out site");
    expect(first.code).toBe(0);
    expect(await read("site/client.md")).toBe(
      "<!-- Generated by Linopress from docs. Edit the source; changes to this file will be overwritten. -->\n\n" +
        "# client\n\nSee [retry](internal/retry.md).\n",
    );
    expect(await read("site/README.md")).toContain("# API Reference\n\n## Modules");
    expect(target.calls).toEqual([]);

    expect((await cli("push --dir docs --out site")).stdout).toContain("Up to date.");

    await rm(join(cwd, "docs", "internal"), { recursive: true });
    const third = await cli("push --dir docs --out site");
    expect(third.stdout).toContain("deleted   internal/retry.md");
    await expect(read("site/internal/retry.md")).rejects.toThrow();
    expect((await readdir(join(cwd, "site"))).sort()).toEqual([
      ".linopress.json",
      "README.md",
      "client.md",
      "guide.md",
    ]);
  });

  it("copies embedded images next to the pages", async () => {
    await mkdir(join(cwd, "docs", "_media"));
    await writeFile(join(cwd, "docs", "_media", "flow.png"), "png");
    await writeFile(join(cwd, "docs", "client.md"), "# client\n\n![Flow](_media/flow.png)\n");
    await cli("push --dir docs --out site");
    expect(await read("site/_media/flow.png")).toBe("png");
    expect(await read("site/client.md")).toContain("![Flow](_media/flow.png)");
  });

  it("won't replace a file it didn't write without --force", async () => {
    await mkdir(join(cwd, "site"));
    await writeFile(join(cwd, "site", "README.md"), "hand-written");
    expect((await cli("plan --dir docs --out site")).stdout).toContain("needs --force");
    const refused = await cli("push --dir docs --out site");
    expect(refused.code).toBe(2);
    expect(refused.stderr).toContain("didn't write: README.md");
    expect(await read("site/README.md")).toBe("hand-written");
    await expect(read("site/client.md")).rejects.toThrow();

    expect((await cli("push --dir docs --out site --force")).code).toBe(0);
    expect(await read("site/README.md")).toContain("# API Reference");
  });

  it("refuses an output folder that overlaps the source", async () => {
    const { code, stderr } = await cli("push --dir docs --out docs/site");
    expect(code).toBe(2);
    expect(stderr).toContain("overlaps the source");
  });
});

describe("transforms per target", () => {
  beforeEach(() =>
    writeFile(
      join(cwd, "docs", "client.md"),
      '# client\n\n| <a id="property-key"></a> `key` | [`retry`](internal/retry.md#retry) |\n\nSee [key](#property-key).\n',
    ),
  );

  it("Linear: strips anchors, unlinks in-page links and drops fragments", async () => {
    const { stdout } = await cli("print --dir docs");
    expect(stdout).toContain("| `key` | [`retry`](linopress://pending/internal/retry.md) |");
    expect(stdout).toContain("See key.");
  });

  it("Markdown: keeps anchors, in-page links and fragments", async () => {
    const { stdout } = await cli("print --dir docs --out site");
    expect(stdout).toContain(
      '| <a id="property-key"></a> `key` | [`retry`](internal/retry.md#retry) |',
    );
    expect(stdout).toContain("See [key](#property-key).");
  });
});

describe("--all", () => {
  const config = (editions: string) =>
    writeFile(join(cwd, "linopress.config.ts"), `export default { editions: { ${editions} } };\n`);

  it("runs every edition with its own target", async () => {
    await config(
      'internal: { dir: "docs", target: "linear", team: "T", title: "Internal" }, ' +
        'public: { dir: "docs", target: "markdown", out: "site", title: "Public" }',
    );
    const plan = await cli("plan --all");
    expect(plan.code).toBe(0);
    expect(plan.stdout).toContain('Edition "internal": 3 pages from docs, nested layout → team:T');
    expect(plan.stdout).toContain('Edition "public": 3 pages from docs → Markdown files in site');

    const push = await cli("push --all", { LINEAR_API_KEY: "lin_api_test" });
    expect(push.code).toBe(0);
    expect(target.live().map((d) => d.title)).toContain("Internal");
    expect(await readFile(join(cwd, "site", "README.md"), "utf8")).toContain("# Public");
  });

  it("keeps going when one edition fails, and exits non-zero", async () => {
    await config(
      'internal: { dir: "missing", target: "linear" }, public: { dir: "docs", target: "markdown", out: "site" }',
    );
    const { code, stderr } = await cli("push --all");
    expect(code).toBe(1);
    expect(stderr).toContain('linopress: edition "internal": ');
    expect(await readFile(join(cwd, "site", "client.md"), "utf8")).toContain("# client");
  });

  it("rejects an edition name or source/target flags alongside --all", async () => {
    await config('a: { dir: "docs", target: "linear" }');
    expect((await cli("plan a --all")).stderr).toContain("not both");
    expect((await cli("plan --all --team T")).stderr).toContain("drop --team");
    expect((await cli("plan --all --flat --title X")).stderr).toContain("drop --flat, --title");
  });

  it("asks for an edition or --all when there are several", async () => {
    await config('a: { dir: "docs", target: "linear" }, b: { dir: "docs", target: "linear" }');
    expect((await cli("plan")).stderr).toContain("Pick an edition (a, b) or pass --all");
  });
});

describe("push to Linear without a team or project", () => {
  it("says where to set one", async () => {
    await writeFile(
      join(cwd, "linopress.config.ts"),
      'export default { editions: { internal: { dir: "docs", target: "linear" } } };\n',
    );
    const { code, stderr } = await cli("push internal", { LINEAR_API_KEY: "k" });
    expect(code).toBe(2);
    expect(stderr).toContain('set team / project on edition "internal"');
  });
});

describe("example (built CLI config, real TypeDoc)", () => {
  const example = fileURLToPath(new URL("../../../example/", import.meta.url));

  it("public → Markdown with anchors and no @internal; internal → Linear with them", async () => {
    let stdout = "";
    const ctx = {
      cwd: example,
      env: {},
      stdout: (t: string) => {
        stdout += t;
      },
      stderr: () => {},
    };
    expect(await run(["push", "public", "--out", join(cwd, "api")], ctx)).toBe(0);
    const files = (await readdir(join(cwd, "api"), { recursive: true })).sort();
    expect(files).not.toContain("internal");
    expect(files).toContain("_media/invoice-lifecycle.png".split("/").join(sep));
    const client = await readFile(join(cwd, "api", "client.md"), "utf8");
    expect(client).toContain('<a id="property-apikey"></a>');
    expect(client).toContain("[`BillingClientOptions`](#billingclientoptions)");
    expect(client).not.toMatch(/rotateKey|RetryPolicy|withRetry/);

    // --typedoc swaps the options file but keeps the edition's typedocOptions (excludeInternal).
    stdout = "";
    expect(await run(["print", "public", "--typedoc", "typedoc.json"], ctx)).toBe(0);
    expect(stdout).toContain("BillingClient");
    expect(stdout).not.toMatch(/rotateKey|RetryPolicy|withRetry/);

    stdout = "";
    expect(await run(["print", "internal"], ctx)).toBe(0);
    expect(stdout).toContain("rotateKey");
    expect(stdout).toContain("<!-- internal/retry.md");
    expect(stdout).not.toContain('<a id="');
  });

  it("resolves typedocOptions paths against the config file's folder", async () => {
    await mkdir(join(cwd, "cfg"));
    await writeFile(join(cwd, "cfg", "intro.md"), "Readme next to the config.\n");
    await writeFile(
      join(cwd, "cfg", "linopress.config.ts"),
      `export default { editions: { m: { typedoc: ${JSON.stringify(join(example, "typedoc.json"))}, ` +
        'typedocOptions: { readme: "./intro.md" }, target: "markdown", out: "out" } } };\n',
    );
    const { code, stdout, stderr } = await cli("print m --config cfg/linopress.config.ts");
    expect(stderr).toBe("");
    expect(code).toBe(0);
    expect(stdout).toContain("Readme next to the config.");
  });
});
