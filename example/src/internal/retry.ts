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
  const attempts = Math.max(1, policy?.attempts ?? 1);
  for (let i = 0; ; i++) {
    try {
      return await fn();
    } catch (error) {
      if (i >= attempts - 1) throw error;
      await new Promise((r) => setTimeout(r, (policy?.baseDelayMs ?? 0) * 2 ** i));
    }
  }
}
