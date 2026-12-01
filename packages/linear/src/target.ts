import {
  type Asset,
  type Container,
  type CreateDocInput,
  DocNotFoundError,
  type DocPosition,
  type DocumentTarget,
  type RemoteDoc,
  type UpdateDocInput,
} from "@linopress/core";
import {
  createGraphQLClient,
  type GraphQLClientOptions,
  type GraphQLRequest,
  LinearApiError,
} from "./client.ts";

const CREATE = `mutation LinopressCreate($input: DocumentCreateInput!) {
  documentCreate(input: $input) { success document { id url } }
}`;

const UPDATE = `mutation LinopressUpdate($id: String!, $input: DocumentUpdateInput!) {
  documentUpdate(id: $id, input: $input) { success document { id trashed archivedAt } }
}`;

/** Linear's "delete" is its trash: the doc is archived, flagged `trashed`, and restorable from the UI. */
const TRASH = `mutation LinopressTrash($id: String!) {
  documentDelete(id: $id) { success }
}`;

const UPLOAD = `mutation LinopressUpload($filename: String!, $contentType: String!, $size: Int!) {
  fileUpload(filename: $filename, contentType: $contentType, size: $size) {
    success uploadFile { uploadUrl assetUrl headers { key value } }
  }
}`;

const READ = `query LinopressDoc($id: String!) {
  document(id: $id) { id trashed archivedAt }
}`;

interface DocState {
  readonly trashed?: boolean | null;
  readonly archivedAt?: string | null;
}

export interface LinearTargetOptions extends Omit<GraphQLClientOptions, "apiKey"> {
  readonly container: Container;
  /** Either a key (a client is created) or a ready request function (tests, custom transport). */
  readonly apiKey?: string;
  readonly request?: GraphQLRequest;
}

/**
 * Maps a position to Linear's fields. Top-level docs are ordered by `sortOrder`; sub-documents by
 * `subDocumentSortOrder` under `parentDocumentId`. We send `parentDocumentId: null` to un-nest.
 */
function positionFields(position: DocPosition): Record<string, unknown> {
  return position.parentId === null
    ? { parentDocumentId: null, sortOrder: position.sortOrder }
    : {
        parentDocumentId: position.parentId,
        subDocumentSortOrder: position.sortOrder,
        sortOrder: position.sortOrder,
      };
}

const NOT_FOUND = /entity not found|could not find|not[ _-]?found/i;

/**
 * True when every error Linear returned reads as "not found". This alone doesn't say *which*
 * entity is missing (it may be a parent doc), so callers confirm with a read of the doc itself.
 */
function looksNotFound(error: unknown): boolean {
  return (
    error instanceof LinearApiError &&
    error.errors.length > 0 &&
    error.errors.every(
      (e) => NOT_FOUND.test(e.message) || NOT_FOUND.test(String(e.extensions?.["code"] ?? "")),
    )
  );
}

const isGone = (doc: DocState | null | undefined) => !doc || !!doc.trashed || !!doc.archivedAt;

/** Linear Documents as a Linopress target, scoped to one team or project. */
export class LinearTarget implements DocumentTarget {
  readonly container: Container;
  readonly #request: GraphQLRequest;
  readonly #fetch: typeof fetch;
  readonly #timeoutMs: number;

  constructor(options: LinearTargetOptions) {
    this.container = options.container;
    this.#fetch = options.fetch ?? fetch;
    this.#timeoutMs = options.timeoutMs ?? 30_000;
    if (options.request) {
      this.#request = options.request;
    } else if (options.apiKey) {
      this.#request = createGraphQLClient({ ...options, apiKey: options.apiKey });
    } else {
      throw new Error("LinearTarget needs an apiKey (LINEAR_API_KEY) or a request function");
    }
  }

  async create(input: CreateDocInput): Promise<RemoteDoc> {
    const containerField = this.container.type === "team" ? "teamId" : "projectId";
    const { parentDocumentId, ...position } = positionFields(input);
    const data = await this.#request<{
      documentCreate: { success: boolean; document: RemoteDoc | null };
    }>(CREATE, {
      input: {
        title: input.title,
        content: input.content,
        [containerField]: this.container.id,
        ...position,
        ...(parentDocumentId !== null && { parentDocumentId }),
      },
    });
    const doc = data.documentCreate?.document;
    if (!data.documentCreate?.success || !doc)
      throw new Error(`documentCreate failed for "${input.title}"`);
    return { id: doc.id, url: doc.url };
  }

  /** Throws `DocNotFoundError` when the doc is deleted, or trashed/archived outside Linopress. */
  async update(id: string, input: UpdateDocInput): Promise<void> {
    const doc = await this.#mutateUpdate(id, {
      ...(input.title !== undefined && { title: input.title }),
      ...(input.content !== undefined && { content: input.content }),
      ...(input.position && positionFields(input.position)),
    });
    // Linear accepts updates to trashed docs; the write landed in the trash, so report it gone.
    if (doc && isGone(doc)) throw new DocNotFoundError(id);
  }

  /**
   * Moves the doc to Linear's trash, which is recoverable from the UI. Linear rejects
   * `documentUpdate` with `trashed: true` ("invalid trashed state"); `documentDelete` is its trash
   * action, and calling it on an already-trashed doc succeeds.
   */
  async archive(id: string): Promise<void> {
    const data = await this.#notFoundAware(id, () =>
      this.#request<{ documentDelete: { success: boolean } | null }>(TRASH, { id }),
    );
    if (!data.documentDelete?.success) throw new Error(`documentDelete failed for ${id}`);
  }

  /**
   * Uploads a file to Linear's storage: `fileUpload` returns a signed URL, the bytes go there with
   * a PUT, and docs reference the returned asset URL (visible to workspace members).
   */
  async uploadAsset(asset: Asset): Promise<string> {
    const filename = asset.path.split("/").pop() || asset.path;
    const data = await this.#request<{
      fileUpload: {
        success: boolean;
        uploadFile: {
          uploadUrl: string;
          assetUrl: string;
          headers: ReadonlyArray<{ key: string; value: string }>;
        } | null;
      } | null;
    }>(UPLOAD, { filename, contentType: asset.contentType, size: asset.data.byteLength });
    const file = data.fileUpload?.uploadFile;
    if (!data.fileUpload?.success || !file)
      throw new Error(`fileUpload failed for "${asset.path}"`);

    const headers: Record<string, string> = {
      "Content-Type": asset.contentType,
      "Cache-Control": "public, max-age=31536000",
    };
    for (const { key, value } of file.headers) headers[key] = value;
    const res = await this.#fetch(file.uploadUrl, {
      method: "PUT",
      headers,
      body: asset.data,
      signal: AbortSignal.timeout(this.#timeoutMs),
    });
    if (!res.ok) {
      throw new LinearApiError(
        `Uploading "${asset.path}" failed with HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`,
        res.status,
      );
    }
    return file.assetUrl;
  }

  /**
   * Returns the doc's state after the update. Throws `DocNotFoundError` only when a read confirms
   * this doc is gone (deleted, purged, trashed or archived); other "not found" errors pass through.
   */
  async #mutateUpdate(id: string, input: Record<string, unknown>): Promise<DocState | null> {
    const data = await this.#notFoundAware(id, () =>
      this.#request<{
        documentUpdate: { success: boolean; document?: DocState | null } | null;
      }>(UPDATE, { id, input }),
    );
    if (!data.documentUpdate?.success) throw new Error(`documentUpdate failed for ${id}`);
    return data.documentUpdate.document ?? null;
  }

  async #notFoundAware<T>(id: string, run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (error) {
      if (looksNotFound(error) && (await this.#confirmGone(id))) throw new DocNotFoundError(id);
      throw error;
    }
  }

  async #confirmGone(id: string): Promise<boolean> {
    try {
      const data = await this.#request<{ document: DocState | null }>(READ, { id });
      return isGone(data.document);
    } catch (error) {
      return looksNotFound(error);
    }
  }
}
