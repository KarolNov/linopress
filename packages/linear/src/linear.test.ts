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

  it("archives by trashing, never by deleting", async () => {
    const f = fakeFetch([{ json: updated }]);
    const target = new LinearTarget({
      container: { type: "team", id: "T" },
      apiKey: "lin_api_x",
      fetch: f.impl,
    });
    await target.archive("d1");
    expect(f.calls[0]?.body.query).toContain("documentUpdate");
    expect(f.calls[0]?.body.query).not.toContain("documentDelete");
    expect(f.calls[0]?.body.variables).toEqual({ id: "d1", input: { trashed: true } });
  });

  it("requires credentials", () => {
    expect(() => new LinearTarget({ container: { type: "team", id: "T" } })).toThrow(
      /LINEAR_API_KEY/,
    );
  });

  it("reports deleted docs as DocNotFoundError and passes other errors through", async () => {
    const f = fakeFetch([
      {
        json: {
          errors: [
            {
              message: "Entity not found: Document",
              extensions: { code: "INVALID_INPUT" },
            },
          ],
        },
      },
      { json: { errors: [{ message: "x", extensions: { code: "NOT_FOUND" } }] } },
      { json: { errors: [{ message: "Argument Validation Error" }] } },
    ]);
    const target = new LinearTarget({
      container: { type: "team", id: "T" },
      apiKey: "lin_api_x",
      fetch: f.impl,
    });
    await expect(target.update("gone", { title: "t" })).rejects.toBeInstanceOf(DocNotFoundError);
    await expect(target.archive("gone")).rejects.toBeInstanceOf(DocNotFoundError);
    await expect(target.update("d1", { title: "t" })).rejects.toBeInstanceOf(LinearApiError);
  });
});
