import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
      'export default { editions: { internal: { dir: "docs", title: "Internal API", linear: { team: "T" } } } };\n',
    );
    const { code, stdout } = await cli("plan internal");
    expect(code).toBe(0);
    expect(stdout).toContain('Edition "internal": 3 pages from docs, nested layout → team:T');
    expect(stdout).toContain("Internal API");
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
      `export default { repository: "${repository}", editions: { e: { dir: "docs" } } };\n`,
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
    expect((await cli("plan --dir docs --team T --project P")).stderr).toContain("not both");
    expect((await cli("plan")).stderr).toContain("No source");
  });
});
