/**
 * Retry helpers shared across the SDK. Not part of the public API.
 *
 * @module internal/retry
 * @internal
 */

/**
 * Exponential backoff policy.
 * @internal
 */
export interface RetryPolicy {
  /** Max attempts including the first one. */
  attempts: number;
  /** Base delay in ms; doubled each attempt. */
  baseDelayMs: number;
}

/**
 * Run `fn`, retrying on failure according to `policy`.
 *
 * ```mermaid
 * flowchart LR
 *   A[call] -->|ok| B[return]
 *   A -->|error| C{attempts left?}
 *   C -->|yes| D[sleep baseDelay * 2^n] --> A
 *   C -->|no| E[throw]
 * ```
 *
 * @internal
 */
export async function withRetry<T>(
  policy: RetryPolicy | undefined,
  fn: () => Promise<T>,
): Promise<T> {
  const attempts = policy?.attempts ?? 1;
  let lastError: unknown;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn();
    } catch (error) {
      lastError = error;
      await new Promise((r) => setTimeout(r, (policy?.baseDelayMs ?? 0) * 2 ** i));
    }
  }
  throw lastError;
}
