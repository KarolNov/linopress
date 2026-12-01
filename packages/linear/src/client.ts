export const LINEAR_ENDPOINT = "https://api.linear.app/graphql";

export interface GraphQLClientOptions {
  /** Personal API key (`lin_api_…`) or OAuth access token. */
  readonly apiKey: string;
  readonly endpoint?: string;
  /** Injectable for tests. Defaults to the global `fetch`. */
  readonly fetch?: typeof fetch;
}

export interface GraphQLErrorEntry {
  readonly message: string;
  readonly extensions?: Record<string, unknown>;
}

export class LinearApiError extends Error {
  readonly status: number;
  readonly errors: readonly GraphQLErrorEntry[];

  constructor(message: string, status: number, errors: readonly GraphQLErrorEntry[] = []) {
    super(message);
    this.name = "LinearApiError";
    this.status = status;
    this.errors = errors;
  }
}

export type GraphQLRequest = <T>(query: string, variables?: Record<string, unknown>) => Promise<T>;

/**
 * Minimal Linear GraphQL client. We don't use `@linear/sdk` for document mutations because its
 * published schema lacks `parentDocumentId`, `subDocumentSortOrder` and `teamId`, which the live
 * API accepts (see docs/spike-findings.md, "Live API introspection").
 */
export function createGraphQLClient(options: GraphQLClientOptions): GraphQLRequest {
  const doFetch = options.fetch ?? fetch;
  const endpoint = options.endpoint ?? LINEAR_ENDPOINT;
  // Personal keys go in raw; OAuth tokens need the Bearer scheme.
  const authorization = options.apiKey.startsWith("lin_api_")
    ? options.apiKey
    : `Bearer ${options.apiKey}`;

  return async <T>(query: string, variables: Record<string, unknown> = {}): Promise<T> => {
    const res = await doFetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: authorization },
      body: JSON.stringify({ query, variables }),
    });
    let body: { data?: T; errors?: GraphQLErrorEntry[] } | undefined;
    try {
      body = (await res.json()) as typeof body;
    } catch {
      body = undefined;
    }
    if (body?.errors?.length) {
      throw new LinearApiError(
        body.errors.map((e) => e.message).join("\n"),
        res.status,
        body.errors,
      );
    }
    if (!res.ok || body?.data === undefined) {
      throw new LinearApiError(`Linear API request failed with HTTP ${res.status}`, res.status);
    }
    return body.data;
  };
}
