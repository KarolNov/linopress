/**
 * Money primitives.
 *
 * | Currency | Minor units | Example        |
 * | -------- | ----------- | -------------- |
 * | `EUR`    | 2           | `1999` = €19.99 |
 * | `JPY`    | 0           | `500` = ¥500   |
 *
 * @module money
 */

/** ISO 4217 currency codes supported by Acme. */
export enum Currency {
  /** Euro */
  EUR = "EUR",
  /** US dollar */
  USD = "USD",
  /** Japanese yen — has **no** minor units. */
  JPY = "JPY",
}

/** An amount of money in minor units (e.g. cents). */
export interface Money {
  /** Amount in minor units. Never a float. */
  amount: number;
  /** Currency of {@link Money.amount}. */
  currency: Currency;
}

/**
 * Format money for humans.
 *
 * @param money - The value to format.
 * @param locale - BCP 47 locale, defaults to `en-US`.
 * @returns A localized string such as `€19.99`.
 *
 * @example
 * ```ts
 * formatMoney({ amount: 1999, currency: Currency.EUR }) // "€19.99"
 * ```
 */
export function formatMoney(money: Money, locale = "en-US"): string {
  const digits = money.currency === Currency.JPY ? 0 : 2;
  return new Intl.NumberFormat(locale, { style: "currency", currency: money.currency }).format(
    money.amount / 10 ** digits,
  );
}
