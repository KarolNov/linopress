import { type RetryPolicy, withRetry } from "./internal/retry.js";
import type { Money } from "./money.js";

/**
 * HTTP client for the Acme Billing API.
 *
 * @module client
 */

/** Options for {@link BillingClient}. */
export interface BillingClientOptions {
  /** API key from the Acme dashboard. */
  apiKey: string;
  /** Override the base URL (staging, mocks). */
  baseUrl?: string;
  /**
   * Retry policy for idempotent requests.
   * @internal
   */
  retry?: RetryPolicy;
}

/**
 * A created invoice. Its `status` moves through this lifecycle:
 *
 * ![Invoice lifecycle: draft → open → paid or void](../media/invoice-lifecycle.png)
 */
export interface Invoice {
  id: string;
  customerId: string;
  total: Money;
  status: "draft" | "open" | "paid" | "void";
}

/**
 * Entry point of the SDK.
 *
 * > [!NOTE]
 * > All methods are safe to call concurrently.
 *
 * @example Create and pay an invoice
 * ```ts
 * const client = new BillingClient({ apiKey: process.env.ACME_KEY! });
 * const invoice = await client.createInvoice("cus_123", { amount: 1999, currency: Currency.EUR });
 * await client.pay(invoice.id);
 * ```
 */
export class BillingClient {
  readonly #options: BillingClientOptions;

  constructor(options: BillingClientOptions) {
    this.#options = { ...options };
  }

  /**
   * Create a draft invoice.
   *
   * @param customerId - Customer to bill.
   * @param total - Amount, see {@link money!formatMoney} for display.
   * @throws {@link BillingError} when the customer does not exist.
   */
  async createInvoice(customerId: string, total: Money): Promise<Invoice> {
    return { id: "inv_1", customerId, total, status: "draft" };
  }

  /**
   * Mark an invoice as paid.
   * @deprecated Use {@link BillingClient.settle} instead.
   */
  async pay(invoiceId: string): Promise<void> {
    return this.settle(invoiceId);
  }

  /** Settle an invoice. Idempotent. */
  async settle(_invoiceId: string): Promise<void> {
    return withRetry(this.#options.retry, async () => {});
  }

  /**
   * Rotate the API key in place. Only used by the admin console.
   * @internal
   */
  rotateKey(next: string): void {
    this.#options.apiKey = next;
  }
}

/** Error thrown by {@link BillingClient}. */
export class BillingError extends Error {
  constructor(
    message: string,
    /** Machine-readable error code. */
    readonly code: "not_found" | "rate_limited" | "invalid",
  ) {
    super(message);
  }
}
