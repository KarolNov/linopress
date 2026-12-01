export const LINEAR_ENDPOINT = "https://api.linear.app/graphql";

export interface GraphQLClientOptions {
  /** Personal API key (`lin_api_…`) or OAuth access token. */
  readonly apiKey: string;
  readonly endpoint?: string;
  /** Injectable for tests. Defaults to the global `fetch`. */
  readonly fetch?: typeof fetch;
  /** Retries after a rate-limit rejection (HTTP 429 or `RATELIMITED`). Default 3. */
  readonly maxRetries?: number;
  /** First backoff delay in ms, doubled per retry; `Retry-After` wins when present. Default 1000. */
  readonly retryDelayMs?: number;
  /** Per-request timeout in ms. Default 30000. */
  readonly timeoutMs?: number;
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

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Rate-limited requests were rejected before running, so retrying them is safe even for mutations.
 * Other failures (5xx, timeouts) are not retried: a create may already have happened.
 */
function isRateLimited(status: number, errors: readonly GraphQLErrorEntry[] | undefined): boolean {
  return status === 429 || (errors ?? []).some((e) => e.extensions?.["code"] === "RATELIMITED");
}

/**
 * Minimal Linear GraphQL client. We don't use `@linear/sdk` for document mutations because its
 * published schema lacks `parentDocumentId`, `subDocumentSortOrder` and `teamId`, which the live
 * API accepts (see docs/spike-findings.md, "Live API introspection").
 */
export function createGraphQLClient(options: GraphQLClientOptions): GraphQLRequest {
  const doFetch = options.fetch ?? fetch;
  const endpoint = options.endpoint ?? LINEAR_ENDPOINT;
  const maxRetries = options.maxRetries ?? 3;
  const retryDelayMs = options.retryDelayMs ?? 1000;
  const timeoutMs = options.timeoutMs ?? 30_000;
  // Personal keys go in raw; OAuth tokens need the Bearer scheme.
  const authorization = options.apiKey.startsWith("lin_api_")
    ? options.apiKey
    : `Bearer ${options.apiKey}`;

  return async <T>(query: string, variables: Record<string, unknown> = {}): Promise<T> => {
    for (let attempt = 0; ; attempt++) {
      const res = await doFetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: authorization },
        body: JSON.stringify({ query, variables }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      const text = await res.text();
      let body: { data?: T | null; errors?: GraphQLErrorEntry[] } | undefined;
      let parseError: unknown;
      try {
        body = JSON.parse(text) as typeof body;
      } catch (error) {
        parseError = error;
      }

      if (attempt < maxRetries && isRateLimited(res.status, body?.errors)) {
        const retryAfter = Number(res.headers.get("retry-after"));
        await sleep(retryAfter > 0 ? retryAfter * 1000 : retryDelayMs * 2 ** attempt);
        continue;
      }
      if (body?.errors?.length) {
        throw new LinearApiError(
          body.errors.map((e) => e.message).join("\n"),
          res.status,
          body.errors,
        );
      }
      if (parseError !== undefined) {
        const reason = parseError instanceof Error ? parseError.message : String(parseError);
        throw new LinearApiError(
          `Linear API returned HTTP ${res.status} with a non-JSON body (${reason}): ${text.slice(0, 200)}`,
          res.status,
        );
      }
      if (!res.ok || body?.data == null) {
        throw new LinearApiError(
          `Linear API request failed with HTTP ${res.status}${res.ok ? " (no data in response)" : ""}`,
          res.status,
        );
      }
      return body.data;
    }
  };
}
