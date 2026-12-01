import {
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
  documentUpdate(id: $id, input: $input) { success }
}`;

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

/** True when Linear rejected a request because the document no longer exists. */
function isNotFound(error: unknown): boolean {
  return (
    error instanceof LinearApiError &&
    error.errors.some(
      (e) => NOT_FOUND.test(e.message) || NOT_FOUND.test(String(e.extensions?.["code"] ?? "")),
    )
  );
}

/** Linear Documents as a Linopress target, scoped to one team or project. */
export class LinearTarget implements DocumentTarget {
  readonly container: Container;
  readonly #request: GraphQLRequest;

  constructor(options: LinearTargetOptions) {
    this.container = options.container;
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
    const doc = data.documentCreate.document;
    if (!data.documentCreate.success || !doc)
      throw new Error(`documentCreate failed for "${input.title}"`);
    return { id: doc.id, url: doc.url };
  }

  async update(id: string, input: UpdateDocInput): Promise<void> {
    await this.#mutateUpdate(id, {
      ...(input.title !== undefined && { title: input.title }),
      ...(input.content !== undefined && { content: input.content }),
      ...(input.position && positionFields(input.position)),
    });
  }

  /**
   * Moves the doc to Linear's trash (`trashed: true`), which is recoverable from the UI.
   * We never call `documentDelete`.
   */
  async archive(id: string): Promise<void> {
    await this.#mutateUpdate(id, { trashed: true });
  }

  /** Throws `DocNotFoundError` when the doc no longer exists (deleted, or purged from trash). */
  async #mutateUpdate(id: string, input: Record<string, unknown>): Promise<void> {
    let data: { documentUpdate: { success: boolean } };
    try {
      data = await this.#request<{ documentUpdate: { success: boolean } }>(UPDATE, { id, input });
    } catch (error) {
      if (isNotFound(error)) throw new DocNotFoundError(id);
      throw error;
    }
    if (!data.documentUpdate.success) throw new Error(`documentUpdate failed for ${id}`);
  }
}
