import type { Asset } from "./assets.ts";

/** Where a doc sits: under `parentId` (or top-level when `null`), at `sortOrder`. */
export interface DocPosition {
  readonly parentId: string | null;
  readonly sortOrder: number;
}

export interface CreateDocInput extends DocPosition {
  readonly title: string;
  readonly content: string;
}

/** Only the fields present are changed. */
export interface UpdateDocInput {
  readonly title?: string;
  readonly content?: string;
  readonly position?: DocPosition;
}

export interface RemoteDoc {
  readonly id: string;
  readonly url: string;
}

/**
 * Thrown by a target when a doc is gone: deleted, or archived outside Linopress.
 * `apply` treats it as recoverable (re-creates the doc, or skips an archive that already happened).
 */
export class DocNotFoundError extends Error {
  readonly docId: string;

  constructor(docId: string, message: string = `Doc ${docId} not found or archived`) {
    super(message);
    this.name = "DocNotFoundError";
    this.docId = docId;
  }
}

/**
 * A place that stores documents (Linear, a fake in tests, ...).
 * A target is bound to one container; the engine never deletes, it archives.
 */
export interface DocumentTarget {
  create(input: CreateDocInput): Promise<RemoteDoc>;
  /** Throws `DocNotFoundError` when the doc is deleted or archived. */
  update(id: string, input: UpdateDocInput): Promise<void>;
  /**
   * Soft-removes a doc (recoverable in the target's UI). Throws `DocNotFoundError` (or resolves)
   * when the doc is already deleted or archived.
   */
  archive(id: string): Promise<void>;
  /**
   * Stores a file (an image a doc embeds) and returns the URL docs should reference.
   * Optional: without it, `apply` fails when there is an image to upload.
   */
  uploadAsset?(asset: Asset): Promise<string>;
}
