import { DocNotFoundError } from "@linopress/core";
import { describe, expect, it } from "vitest";
import { createGraphQLClient, LinearApiError } from "./client.ts";
import { LinearTarget } from "./target.ts";

interface Captured {
  url: string;
  headers: Record<string, string>;
  body: { query: string; variables: Record<string, unknown> };
}

function fakeFetch(responses: Array<{ status?: number; json: unknown }>) {
  const calls: Captured[] = [];
  const impl = (async (url: string, init: RequestInit) => {
    calls.push({
      url,
      headers: init.headers as Record<string, string>,
      body: JSON.parse(String(init.body)),
    });
    const next = responses.shift() ?? { json: { data: {} } };
    return new Response(JSON.stringify(next.json), { status: next.status ?? 200 });
  }) as unknown as typeof fetch;
  return { impl, calls };
}

const created = {
  data: { documentCreate: { success: true, document: { id: "d1", url: "https://linear.app/d1" } } },
};
const updated = { data: { documentUpdate: { success: true } } };

describe("createGraphQLClient", () => {
  it("sends personal keys raw and OAuth tokens as Bearer", async () => {
    const f = fakeFetch([{ json: { data: { ok: 1 } } }, { json: { data: { ok: 1 } } }]);
    await createGraphQLClient({ apiKey: "lin_api_x", fetch: f.impl })("{ ok }");
    await createGraphQLClient({ apiKey: "oauth-token", fetch: f.impl })("{ ok }");
    expect(f.calls.map((c) => c.headers["Authorization"])).toEqual([
      "lin_api_x",
      "Bearer oauth-token",
    ]);
  });

  it("raises GraphQL errors and HTTP failures", async () => {
    const f = fakeFetch([
      { json: { errors: [{ message: "Argument Validation Error" }] } },
      { status: 500, json: {} },
    ]);
    const gql = createGraphQLClient({ apiKey: "lin_api_x", fetch: f.impl });
    await expect(gql("{ x }")).rejects.toThrow("Argument Validation Error");
    await expect(gql("{ x }")).rejects.toBeInstanceOf(LinearApiError);
  });

  it("raises LinearApiError for null data and non-JSON bodies", async () => {
    const f = fakeFetch([{ json: { data: null } }]);
    const gql = createGraphQLClient({ apiKey: "lin_api_x", fetch: f.impl });
    await expect(gql("{ x }")).rejects.toBeInstanceOf(LinearApiError);

    const html = (async () =>
      new Response("<html>portal</html>", { status: 200 })) as unknown as typeof fetch;
    await expect(
      createGraphQLClient({ apiKey: "lin_api_x", fetch: html })("{ x }"),
    ).rejects.toThrow(/non-JSON body.*<html>portal/);
  });

  it("retries rate-limited requests, then gives up", async () => {
    const limited = {
      json: { errors: [{ message: "slow down", extensions: { code: "RATELIMITED" } }] },
    };
    const f = fakeFetch([limited, { status: 429, json: {} }, { json: { data: { ok: 1 } } }]);
    const gql = createGraphQLClient({ apiKey: "lin_api_x", fetch: f.impl, retryDelayMs: 0 });
    await expect(gql("{ ok }")).resolves.toEqual({ ok: 1 });
    expect(f.calls).toHaveLength(3);

    const g = fakeFetch([limited, limited]);
    const once = createGraphQLClient({
      apiKey: "lin_api_x",
      fetch: g.impl,
      maxRetries: 1,
      retryDelayMs: 0,
    });
    await expect(once("{ ok }")).rejects.toThrow("slow down");
    expect(g.calls).toHaveLength(2);
  });
});

describe("LinearTarget", () => {
  it("creates a nested team doc with parentDocumentId + subDocumentSortOrder", async () => {
    const f = fakeFetch([{ json: created }]);
    const target = new LinearTarget({
      container: { type: "team", id: "T" },
      apiKey: "lin_api_x",
      fetch: f.impl,
    });
    const doc = await target.create({
      title: "client",
      content: "c",
      parentId: "root",
      sortOrder: 2,
    });
    expect(doc).toEqual({ id: "d1", url: "https://linear.app/d1" });
    expect(f.calls[0]?.body.variables).toEqual({
      input: {
        title: "client",
        content: "c",
        teamId: "T",
        parentDocumentId: "root",
        subDocumentSortOrder: 2,
        sortOrder: 2,
      },
    });
  });

  it("creates a flat project doc with sortOrder only", async () => {
    const f = fakeFetch([{ json: created }]);
    const target = new LinearTarget({
      container: { type: "project", id: "P" },
      apiKey: "lin_api_x",
      fetch: f.impl,
    });
    await target.create({ title: "API · money", content: "m", parentId: null, sortOrder: 3 });
    expect(f.calls[0]?.body.variables).toEqual({
      input: { title: "API · money", content: "m", projectId: "P", sortOrder: 3 },
    });
  });

  it("updates only the given fields, and un-nests with parentDocumentId: null", async () => {
    const f = fakeFetch([{ json: updated }, { json: updated }]);
    const target = new LinearTarget({
      container: { type: "team", id: "T" },
      apiKey: "lin_api_x",
      fetch: f.impl,
    });
    await target.update("d1", { content: "new" });
    await target.update("d1", { position: { parentId: null, sortOrder: 1 } });
    expect(f.calls.map((c) => c.body.variables)).toEqual([
      { id: "d1", input: { content: "new" } },
      { id: "d1", input: { parentDocumentId: null, sortOrder: 1 } },
    ]);
  });

  it("archives with documentDelete, Linear's (recoverable) trash action", async () => {
    const f = fakeFetch([{ json: { data: { documentDelete: { success: true } } } }]);
    const target = new LinearTarget({
      container: { type: "team", id: "T" },
      apiKey: "lin_api_x",
      fetch: f.impl,
    });
    await target.archive("d1");
    expect(f.calls[0]?.body.query).toContain("documentDelete");
    expect(f.calls[0]?.body.variables).toEqual({ id: "d1" });
  });

  it("requires credentials", () => {
    expect(() => new LinearTarget({ container: { type: "team", id: "T" } })).toThrow(
      /LINEAR_API_KEY/,
    );
  });

  it("reports deleted docs as DocNotFoundError only after a read confirms it", async () => {
    const notFound = {
      json: {
        errors: [{ message: "Entity not found: Document", extensions: { code: "INVALID_INPUT" } }],
      },
    };
    const f = fakeFetch([
      notFound,
      notFound, // read-back of "gone": also not found
      { json: { errors: [{ message: "x", extensions: { code: "NOT_FOUND" } }] } },
      { json: { data: { document: null } } },
      { json: { errors: [{ message: "Argument Validation Error" }] } },
      notFound, // e.g. a stale parentDocumentId...
      { json: { data: { document: { id: "d1", trashed: false, archivedAt: null } } } }, // ...but d1 is live
    ]);
    const target = new LinearTarget({
      container: { type: "team", id: "T" },
      apiKey: "lin_api_x",
      fetch: f.impl,
    });
    await expect(target.update("gone", { title: "t" })).rejects.toBeInstanceOf(DocNotFoundError);
    await expect(target.archive("gone")).rejects.toBeInstanceOf(DocNotFoundError);
    await expect(target.update("d1", { title: "t" })).rejects.toBeInstanceOf(LinearApiError);
    const moved = target.update("d1", { position: { parentId: "stale", sortOrder: 0 } });
    await expect(moved).rejects.toBeInstanceOf(LinearApiError);
    await expect(moved).rejects.not.toBeInstanceOf(DocNotFoundError);
  });

  it("reports a doc trashed outside Linopress as DocNotFoundError on update", async () => {
    const f = fakeFetch([
      {
        json: {
          data: {
            documentUpdate: {
              success: true,
              document: { id: "d1", trashed: true, archivedAt: null },
            },
          },
        },
      },
    ]);
    const target = new LinearTarget({
      container: { type: "team", id: "T" },
      apiKey: "lin_api_x",
      fetch: f.impl,
    });
    await expect(target.update("d1", { content: "c" })).rejects.toBeInstanceOf(DocNotFoundError);
  });

  it("nests docs in a project container too", async () => {
    const f = fakeFetch([{ json: created }]);
    const target = new LinearTarget({
      container: { type: "project", id: "P" },
      apiKey: "lin_api_x",
      fetch: f.impl,
    });
    await target.create({ title: "t", content: "c", parentId: "root", sortOrder: 1 });
    expect(f.calls[0]?.body.variables).toEqual({
      input: {
        title: "t",
        content: "c",
        projectId: "P",
        parentDocumentId: "root",
        subDocumentSortOrder: 1,
        sortOrder: 1,
      },
    });
  });

  describe("uploadAsset", () => {
    const asset = {
      path: "_media/flow.png",
      hash: "h",
      contentType: "image/png",
      data: new TextEncoder().encode("png-bytes"),
    };
    const signed = {
      data: {
        fileUpload: {
          success: true,
          uploadFile: {
            uploadUrl: "https://storage.test/signed?sig=1",
            assetUrl: "https://uploads.linear.app/a/flow.png",
            headers: [{ key: "x-goog-meta-id", value: "42" }],
          },
        },
      },
    };

    function uploadFetch(putStatus: number) {
      const calls: Array<{ url: string; init: RequestInit }> = [];
      const impl = (async (url: string, init: RequestInit) => {
        calls.push({ url, init });
        return url === "https://storage.test/signed?sig=1"
          ? new Response(putStatus === 200 ? "" : "denied", { status: putStatus })
          : new Response(JSON.stringify(signed), { status: 200 });
      }) as unknown as typeof fetch;
      return { impl, calls };
    }

    it("requests a signed URL, PUTs the bytes with Linear's headers, returns the asset URL", async () => {
      const f = uploadFetch(200);
      const target = new LinearTarget({
        container: { type: "team", id: "T" },
        apiKey: "lin_api_x",
        fetch: f.impl,
      });
      expect(await target.uploadAsset(asset)).toBe("https://uploads.linear.app/a/flow.png");

      const [gql, put] = f.calls;
      expect(JSON.parse(String(gql?.init.body)).variables).toEqual({
        filename: "flow.png",
        contentType: "image/png",
        size: 9,
      });
      expect(put?.init.method).toBe("PUT");
      expect(put?.init.body).toBe(asset.data);
      expect(put?.init.headers).toMatchObject({
        "Content-Type": "image/png",
        "x-goog-meta-id": "42",
      });
    });

    it("fails when the PUT is rejected", async () => {
      const target = new LinearTarget({
        container: { type: "team", id: "T" },
        apiKey: "lin_api_x",
        fetch: uploadFetch(403).impl,
      });
      await expect(target.uploadAsset(asset)).rejects.toThrow(/_media\/flow\.png.*HTTP 403/);
    });
  });
});
