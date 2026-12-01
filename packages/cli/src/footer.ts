import { isAbsolute, relative, sep } from "node:path";
import type { DocNode } from "@linopress/core";

/** Where the code lives, so footers can link to it. */
export interface Repository {
  /** Web URL of the repository, e.g. `https://github.com/acme/billing`. */
  readonly url: string;
  /** Absolute path of the checkout's root (`git rev-parse --show-toplevel`). */
  readonly root: string;
}

export interface FooterOptions {
  /** The edition's source as shown to users (`typedoc.json`, `docs`). */
  readonly source: string;
  /** Full commit sha, if known. */
  readonly sha: string | null;
  /**
   * Links to source files need both a repository and a sha. Pass `null` when the commit isn't on
   * the remote, so footers don't link to code the web host doesn't have.
   */
  readonly repository: Repository | null;
  /** Source files are shown relative to this directory (the config file's, or cwd). */
  readonly displayBase: string;
}

const toPosix = (path: string) => path.split(sep).join("/");
const code = (text: string) => `\`${text}\``;

/**
 * Turns a repository reference into a web URL: an `https://` URL, an SSH remote
 * (`git@github.com:acme/billing.git`, `ssh://git@github.com/acme/billing`), a URL without a scheme
 * (`github.com/acme/billing`) or GitHub shorthand (`acme/billing`). Returns `null` when it isn't
 * recognized, including SSH host aliases (`git@github-work:acme/billing`), whose web host isn't known.
 */
export function repositoryWebUrl(ref: string): string | null {
  const trimmed = ref.trim();
  let host: string;
  let path: string;
  const scp = /^[\w.-]+@([\w.-]+):(?!\/)(.+)$/.exec(trimmed);
  const bare = /^([\w-]+(?:\.[\w-]+)+(?::\d+)?)\/([^/\s]+\/[^\s]+)$/.exec(trimmed);
  if (scp?.[1] && scp[2]) {
    host = scp[1];
    path = scp[2];
  } else if (/^[\w-]+\/(?!\.)[\w.-]+$/.test(trimmed)) {
    // GitHub owners can't contain dots, so `../billing` or `acme.io/x` isn't shorthand.
    host = "github.com";
    path = trimmed;
  } else if (bare?.[1] && bare[2]) {
    host = bare[1];
    path = bare[2];
  } else {
    let url: URL;
    try {
      url = new URL(trimmed);
    } catch {
      return null;
    }
    if (!["https:", "http:", "ssh:", "git:", "git+ssh:"].includes(url.protocol)) return null;
    // An http(s) port is the web server's; an SSH or git port isn't.
    host = url.protocol.startsWith("http") ? url.host : url.hostname;
    path = url.pathname;
  }
  // A host without a dot is an SSH alias or a local name, not a web host.
  if (!/^[\w-]+(?:\.[\w-]+)+(?::\d+)?$/.test(host)) return null;
  const clean = path.replace(/^\/+|\/+$/g, "").replace(/\.git$/, "");
  if (!clean || clean.split("/").some((part) => part === "." || part === "..")) return null;
  return `https://${host}/${clean}`;
}

type Forge = "github" | "gitlab" | "bitbucket";

/** URL shapes differ per host; anything unknown is assumed to be GitHub-like (GitHub, Gitea, Forgejo). */
function forgeOf(repositoryUrl: string): Forge {
  const host = new URL(repositoryUrl).hostname;
  if (host === "bitbucket.org" || host.startsWith("bitbucket.")) return "bitbucket";
  if (host === "gitlab.com" || host.startsWith("gitlab.")) return "gitlab";
  return "github";
}

/** Link to the commit `sha` on the repository's web host. */
export function commitUrl(repository: Repository, sha: string): string {
  const segment = { github: "commit", gitlab: "-/commit", bitbucket: "commits" }[
    forgeOf(repository.url)
  ];
  return `${repository.url}/${segment}/${sha}`;
}

/** Link to `file` at `sha`, or `null` when the file is outside the repository. */
export function sourceUrl(repository: Repository, sha: string, file: string): string | null {
  const rel = relative(repository.root, file);
  if (!rel || rel.startsWith("..") || isAbsolute(rel)) return null;
  const path = toPosix(rel).split("/").map(encodeURIComponent).join("/");
  const segment = { github: "blob", gitlab: "-/blob", bitbucket: "src" }[forgeOf(repository.url)];
  return `${repository.url}/${segment}/${sha}/${path}`;
}

/**
 * The note appended to every doc: which source files it was generated from (linked to the code at
 * that commit when the repository is known) and that edits belong in the repo. Pages without known
 * sources name the page and the edition's source instead. Never part of the content hash.
 */
export function makeFooter(options: FooterOptions): (node: DocNode) => string {
  const { sha, repository } = options;
  const shortSha = sha?.slice(0, 7);
  const at = shortSha
    ? ` at ${repository && sha ? `[${code(shortSha)}](${commitUrl(repository, sha)})` : code(shortSha)}`
    : "";
  return (node) => {
    const files = (node.sources ?? []).map((file) => {
      const shown = code(toPosix(relative(options.displayBase, file)));
      const url = repository && sha ? sourceUrl(repository, sha, file) : null;
      return url ? `[${shown}](${url})` : shown;
    });
    const from =
      files.length > 0 ? files.join(", ") : `${code(node.path)} (${code(options.source)})`;
    return (
      `---\n\n_Generated by Linopress from ${from}${at}. ` +
      "Edit the doc comments in the repo; changes made here will be overwritten._\n"
    );
  };
}

/**
 * The comment put at the top of every generated Markdown file: which source files it comes from and
 * that edits belong there. Unlike the Linear footer it has no commit sha, so a new commit alone
 * doesn't rewrite every file of a committed docs folder.
 */
export function makeHeader(
  options: Pick<FooterOptions, "source" | "displayBase">,
): (node: DocNode) => string {
  return (node) => {
    const files = (node.sources ?? []).map((file) => toPosix(relative(options.displayBase, file)));
    const from = files.length > 0 ? files.join(", ") : options.source;
    const edit = files.length > 0 ? "Edit the doc comments there" : "Edit the source";
    // `--` can't appear inside an HTML comment: break up every run of hyphens (`--->` included).
    return `<!-- Generated by Linopress from ${from.replace(/-(?=-)/g, "-\\")}. ${edit}; changes to this file will be overwritten. -->`;
  };
}
