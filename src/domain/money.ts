/**
 * Money is always an integer count of the currency's minor unit (cents for USD,
 * whole yen for JPY). Nothing here touches floating-point amounts except where a
 * ratio is rounded back to a whole number of minor units.
 */
export type Money = number;

export interface Currency {
  code: string;
  symbol: string;
  /** Digits after the decimal point: 2 for cents, 0 for currencies without a minor unit. */
  digits: 0 | 2 | 3;
}

export const CURRENCIES: readonly Currency[] = [
  { code: 'USD', symbol: '$', digits: 2 },
  { code: 'EUR', symbol: '€', digits: 2 },
  { code: 'GBP', symbol: '£', digits: 2 },
  { code: 'CAD', symbol: 'CA$', digits: 2 },
  { code: 'AUD', symbol: 'A$', digits: 2 },
  { code: 'CHF', symbol: 'CHF ', digits: 2 },
  { code: 'INR', symbol: '₹', digits: 2 },
  { code: 'JPY', symbol: '¥', digits: 0 },
  { code: 'KRW', symbol: '₩', digits: 0 },
  { code: 'KWD', symbol: 'KD ', digits: 3 },
];

export function findCurrency(code: string): Currency | undefined {
  return CURRENCIES.find((currency) => currency.code === code);
}

/**
 * The largest amount accepted anywhere, far below Number.MAX_SAFE_INTEGER so that
 * sums of many years of transactions stay exact.
 */
export const MAX_AMOUNT: Money = 1_000_000_000_000;

export function isMoney(value: unknown): value is Money {
  return typeof value === 'number' && Number.isSafeInteger(value) && Math.abs(value) <= MAX_AMOUNT;
}

export function sum(amounts: readonly Money[]): Money {
  return amounts.reduce((total, amount) => total + amount, 0);
}

export type ParseResult = { ok: true; amount: Money } | { ok: false; error: string };

/**
 * Reads an amount typed by the user, such as "12", "1,234.50" or "0.5". Commas
 * and spaces group thousands; a point marks the decimals. Signs are not accepted:
 * whether money comes in or goes out is chosen separately.
 */
export function parseAmount(text: string, currency: Currency): ParseResult {
  const cleaned = text.trim().replace(/[\s,]/g, '');
  if (cleaned === '') return { ok: false, error: 'Enter an amount.' };
  const match = /^(\d*)(?:\.(\d*))?$/.exec(cleaned);
  if (!match || (match[1] === '' && (match[2] ?? '') === '')) {
    return { ok: false, error: 'Use digits, with an optional decimal point.' };
  }
  const fraction = match[2] ?? '';
  if (fraction.length > currency.digits) {
    return {
      ok: false,
      error:
        currency.digits === 0
          ? `${currency.code} amounts have no decimals.`
          : `${currency.code} amounts have at most ${currency.digits} decimals.`,
    };
  }
  const whole = match[1].replace(/^0+(?=\d)/, '');
  // Compared as text first so huge inputs never pass through an inexact number.
  if (whole.length > 15) return { ok: false, error: 'That amount is too large.' };
  const amount = Number(whole || '0') * 10 ** currency.digits + Number(fraction.padEnd(currency.digits, '0') || '0');
  if (amount > MAX_AMOUNT) return { ok: false, error: 'That amount is too large.' };
  return { ok: true, amount };
}

/** "1234.5" style text for an input field: no grouping, no symbol, trailing zeros kept. */
export function amountToInput(amount: Money, currency: Currency): string {
  const { whole, fraction } = split(Math.abs(amount), currency);
  return fraction === '' ? whole : `${whole}.${fraction}`;
}

function split(absolute: Money, currency: Currency): { whole: string; fraction: string } {
  const scale = 10 ** currency.digits;
  const whole = String(Math.floor(absolute / scale));
  const fraction = currency.digits === 0 ? '' : String(absolute % scale).padStart(currency.digits, '0');
  return { whole, fraction };
}

function group(whole: string): string {
  return whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/**
 * "$1,234.50", "-$12.00" or "¥5,000". Hand-rolled so output does not depend on
 * device Intl support. `signed` adds "+" to positive amounts.
 */
export function formatMoney(amount: Money, currency: Currency, options: { signed?: boolean } = {}): string {
  const { whole, fraction } = split(Math.abs(amount), currency);
  const sign = amount < 0 ? '-' : options.signed && amount > 0 ? '+' : '';
  return `${sign}${currency.symbol}${group(whole)}${fraction === '' ? '' : `.${fraction}`}`;
}

/** Divides and rounds up, for "at least this much per month" figures. Both arguments must be positive. */
export function ceilDivide(amount: Money, parts: number): Money {
  if (parts <= 0) throw new Error('Cannot divide into fewer than one part.');
  return Math.ceil(amount / parts);
}

/**
 * Splits `total` in proportion to `weights` so that the parts add up to exactly
 * `total` (largest remainder method; ties go to the earlier weight).
 */
export function allocate(total: number, weights: readonly number[]): number[] {
  const weightSum = sum(weights);
  if (weights.length === 0) return [];
  if (weights.some((weight) => weight < 0)) throw new Error('Weights cannot be negative.');
  if (weightSum === 0) return weights.map(() => 0);
  const sign = total < 0 ? -1 : 1;
  const absolute = Math.abs(total);
  const exact = weights.map((weight) => (absolute * weight) / weightSum);
  const parts = exact.map(Math.floor);
  let left = absolute - sum(parts);
  const order = exact
    .map((value, index) => ({ index, remainder: value - parts[index] }))
    .sort((a, b) => b.remainder - a.remainder || a.index - b.index);
  for (const { index } of order) {
    if (left === 0) break;
    parts[index]++;
    left--;
  }
  return parts.map((part) => part * sign);
}

/** Basis points (1/100 of a percent) shown as "12.5%"; trailing zeros dropped. */
export function formatShare(basisPoints: number): string {
  const percent = (basisPoints / 100).toFixed(1);
  return `${percent.endsWith('.0') ? percent.slice(0, -2) : percent}%`;
}
