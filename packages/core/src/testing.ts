import type { Asset } from "./assets.ts";
import {
  type CreateDocInput,
  DocNotFoundError,
  type DocumentTarget,
  type RemoteDoc,
  type UpdateDocInput,
} from "./target.ts";

export interface FakeDoc {
  readonly id: string;
  readonly url: string;
  title: string;
  content: string;
  parentId: string | null;
  sortOrder: number;
  archived: boolean;
}

export type FakeCall =
  | { readonly op: "create"; readonly input: CreateDocInput }
  | { readonly op: "update"; readonly id: string; readonly input: UpdateDocInput }
  | { readonly op: "archive"; readonly id: string }
  | { readonly op: "upload"; readonly path: string; readonly hash: string };

/** In-memory `DocumentTarget` for tests. Records every call. */
export class FakeTarget implements DocumentTarget {
  readonly docs: Map<string, FakeDoc> = new Map();
  readonly calls: FakeCall[] = [];
  /** Uploaded files by URL. */
  readonly uploads: Map<string, Asset> = new Map();
  #next = 1;

  async create(input: CreateDocInput): Promise<RemoteDoc> {
    this.calls.push({ op: "create", input });
    if (input.parentId !== null) this.#get(input.parentId);
    const id = `doc-${this.#next++}`;
    const doc: FakeDoc = { id, url: `https://fake.test/doc/${id}`, archived: false, ...input };
    this.docs.set(id, doc);
    return { id, url: doc.url };
  }

  async update(id: string, input: UpdateDocInput): Promise<void> {
    this.calls.push({ op: "update", id, input });
    const doc = this.#get(id);
    if (input.title !== undefined) doc.title = input.title;
    if (input.content !== undefined) doc.content = input.content;
    if (input.position) {
      if (input.position.parentId !== null) this.#get(input.position.parentId);
      doc.parentId = input.position.parentId;
      doc.sortOrder = input.position.sortOrder;
    }
  }

  async archive(id: string): Promise<void> {
    this.calls.push({ op: "archive", id });
    this.#get(id).archived = true;
  }

  async uploadAsset(asset: Asset): Promise<string> {
    this.calls.push({ op: "upload", path: asset.path, hash: asset.hash });
    const url = `https://fake.test/upload/${this.#next++}/${asset.path.split("/").pop()}`;
    this.uploads.set(url, asset);
    return url;
  }

  /** Live (non-archived) docs. */
  live(): FakeDoc[] {
    return [...this.docs.values()].filter((d) => !d.archived);
  }

  #get(id: string): FakeDoc {
    const doc = this.docs.get(id);
    if (!doc) throw new DocNotFoundError(id, `No doc ${id}`);
    if (doc.archived) throw new DocNotFoundError(id, `Doc ${id} is archived`);
    return doc;
  }
}
