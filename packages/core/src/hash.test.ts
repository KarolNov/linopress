import { describe, expect, it } from "vitest";
import { contentHash, normalizeMarkdown } from "./hash.ts";

describe("normalizeMarkdown", () => {
  it("normalizes line endings and trailing blank lines", () => {
    expect(normalizeMarkdown("a\r\nb\r\n\r\n\n")).toBe("a\nb\n");
  });

  it("keeps hard line breaks and leading indentation", () => {
    expect(normalizeMarkdown("    code\na  \nb\n")).toBe("    code\na  \nb\n");
  });
});

describe("contentHash", () => {
  it("is stable and short", () => {
    const h = contentHash("# Body\n");
    expect(h).toMatch(/^[0-9a-f]{16}$/);
    expect(contentHash("# Body\n")).toBe(h);
  });

  it("ignores cosmetic whitespace differences", () => {
    expect(contentHash("line\r\nnext  \n\n")).toBe(contentHash("line\nnext"));
  });

  it("treats a new hard line break as a change", () => {
    expect(contentHash("one  \ntwo")).not.toBe(contentHash("one\ntwo"));
  });

  it("changes when the body changes", () => {
    expect(contentHash("body!")).not.toBe(contentHash("body"));
  });
});
