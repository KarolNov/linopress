import { describe, expect, it } from "vitest";
import { emptyManifest, parseManifest, serializeManifest } from "./manifest.ts";
import { containerKey, parseContainerKey } from "./model.ts";

describe("manifest", () => {
  it("round-trips", () => {
    const m = {
      ...emptyManifest(),
      containers: {
        "team:T": {
          "README.md": {
            id: "1",
            url: "u",
            title: "API",
            parentPath: null,
            sortOrder: 0,
            hash: "abc",
          },
        },
      },
    };
    expect(parseManifest(serializeManifest(m))).toEqual(m);
  });

  it("round-trips uploaded assets and reads manifests without them", () => {
    const m = {
      ...emptyManifest(),
      assets: { "internal@team:T": { "_media/flow.png": { hash: "h", url: "https://u/flow" } } },
    };
    expect(parseManifest(serializeManifest(m))).toEqual(m);
    expect(parseManifest('{"version":1,"containers":{}}').assets).toEqual({});
    expect(() =>
      parseManifest('{"version":1,"containers":{},"assets":{"k":{"a.png":{"hash":1}}}}'),
    ).toThrow('Manifest asset "a.png"');
  });

  it("reads the original unversioned format", () => {
    const m = parseManifest(
      JSON.stringify({ "team:T": { "client.md": { id: "1", url: "u", hash: "h" } } }),
    );
    expect(m.containers["team:T"]?.["client.md"]).toEqual({
      id: "1",
      url: "u",
      title: "",
      parentPath: null,
      sortOrder: -1,
      hash: "h",
    });
  });

  it("rejects malformed entries and unknown versions", () => {
    expect(() => parseManifest('{"version":1,"containers":{"team:T":{"a.md":{}}}}')).toThrow(/id/);
    expect(() => parseManifest('{"version":2,"containers":{}}')).toThrow(/version/);
  });
});

describe("container keys", () => {
  it("round-trips", () => {
    expect(containerKey({ type: "project", id: "p1" })).toBe("project:p1");
    expect(parseContainerKey("team:abc")).toEqual({ type: "team", id: "abc" });
    expect(() => parseContainerKey("org:x")).toThrow();
  });
});
