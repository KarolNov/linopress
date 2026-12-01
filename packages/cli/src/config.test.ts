import { describe, expect, it } from "vitest";
import { validateConfig } from "./config.ts";

const problems = (raw: unknown): string => {
  try {
    validateConfig(raw);
  } catch (error) {
    return (error as Error).message;
  }
  return "";
};

describe("validateConfig", () => {
  it("accepts a Linear and a Markdown edition", () => {
    const config = {
      repository: "acme/billing",
      editions: {
        internal: { typedoc: "typedoc.json", target: "linear", team: "T", layout: "flat" },
        public: {
          typedoc: "typedoc.json",
          typedocOptions: { excludeInternal: true },
          target: "markdown",
          out: "docs/api",
          title: "API",
        },
        "plan-only": { dir: "docs", target: "linear", team: undefined },
      },
    };
    expect(validateConfig(config)).toBe(config);
  });

  it("gives every Markdown edition its own out folder", () => {
    const md = (out: string) => ({ dir: "d", target: "markdown", out });
    expect(problems({ editions: { a: md("docs/api"), b: md("./docs/api/") } })).toContain(
      "editions.b.out: overlaps editions.a.out",
    );
    expect(problems({ editions: { a: md("docs"), b: md("docs/api") } })).toContain(
      "editions.b.out: overlaps editions.a.out",
    );
    expect(problems({ editions: { a: md("docs/api"), b: md("docs/beta") } })).toBe("");
  });

  it("needs a target, and out for Markdown", () => {
    expect(problems({ editions: { a: { dir: "d" } } })).toContain(
      'editions.a.target: must be "linear" or "markdown"',
    );
    expect(problems({ editions: { a: { dir: "d", target: "markdown" } } })).toContain(
      'editions.a.out: is required for target: "markdown"',
    );
  });

  it("rejects options of the other target, unknown options and the old linear key", () => {
    const message = problems({
      editions: {
        a: { dir: "d", target: "markdown", out: "o", team: "T" },
        b: { dir: "d", target: "linear", out: "o", excludeInternal: true },
        c: { dir: "d", target: "linear", linear: { team: "T" } },
      },
      manifets: "x",
    });
    expect(message).toContain('editions.a.team: only applies to target: "linear"');
    expect(message).toContain('editions.b.out: only applies to target: "markdown"');
    expect(message).toContain("editions.b.excludeInternal: unknown option");
    expect(message).toContain('editions.c.linear: replaced by target: "linear"');
    expect(message).toContain("manifets: unknown option");
  });

  it("rejects conflicting and malformed values", () => {
    const message = problems({
      editions: {
        a: { typedoc: "t.json", dir: "d", target: "linear", team: "T", project: "P" },
        b: { dir: "", target: "linear", layout: "tree", typedocOptions: ["x"] },
      },
    });
    expect(message).toContain("editions.a: set typedoc or dir, not both");
    expect(message).toContain("editions.a: set team or project, not both");
    expect(message).toContain("editions.b.dir: must be a non-empty string");
    expect(message).toContain('editions.b.layout: must be "nested" or "flat"');
    expect(message).toContain("editions.b.typedocOptions: must be an object");
  });

  it("needs editions", () => {
    expect(problems({})).toContain("editions: must be an object");
    expect(problems(null)).toContain("must export an object");
  });
});
