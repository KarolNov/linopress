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
 * A place that stores documents (Linear, a fake in tests, ...).
 * A target is bound to one container; the engine never deletes, it archives.
 */
export interface DocumentTarget {
  create(input: CreateDocInput): Promise<RemoteDoc>;
  update(id: string, input: UpdateDocInput): Promise<void>;
  /** Soft-removes a doc (recoverable in the target's UI). */
  archive(id: string): Promise<void>;
}
