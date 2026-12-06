/**
 * Exchange rates entered by the user. A rate says how many units of `to` one
 * unit of `from` buys on a date, stored as an integer scaled by 10^8 so that
 * conversions are exact integer arithmetic. The rate used for a day is the most
 * recent one entered on or before it; a rate also works in reverse, and two
 * rates through a third currency are combined when no direct rate exists.
 */
import { DayKey, isDayKey } from '../date';
import { Currency, Money, findCurrency } from '../money';
import { ExchangeRate, Ledger } from '../model';

export const RATE_SCALE = 100_000_000;
const RATE_SCALE_BIG = 100_000_000n;
/** No currency is worth more than ten million of another. */
export const MAX_RATE = 10_000_000 * RATE_SCALE;

/** Reads "1.0842" or "0,9223" into a scaled rate; null for anything else, including zero. */
export function parseRate(text: string): number | null {
  const match = /^\s*(\d{1,8})(?:[.,](\d{1,8}))?\s*$/.exec(text);
  if (!match) return null;
  const scaled = Number(match[1]) * RATE_SCALE + Number((match[2] ?? '').padEnd(8, '0') || '0');
  return scaled > 0 && scaled <= MAX_RATE ? scaled : null;
}

/** "1.0842": the scaled rate as a decimal, without trailing zeros (at least two decimals shown). */
export function formatRate(scaled: number): string {
  const whole = Math.floor(scaled / RATE_SCALE);
  const fraction = String(scaled % RATE_SCALE).padStart(8, '0').replace(/0+$/, '').padEnd(2, '0');
  return `${whole}.${fraction}`;
}

/** Divides with rounding half away from zero. */
function divideRounded(numerator: bigint, denominator: bigint): bigint {
  const negative = numerator < 0n !== denominator < 0n;
  const a = numerator < 0n ? -numerator : numerator;
  const b = denominator < 0n ? -denominator : denominator;
  const quotient = (a * 2n + b) / (b * 2n);
  return negative ? -quotient : quotient;
}

/** Converts minor units of one currency to another at a scaled rate, rounding half away from zero. */
export function convertAmount(amount: Money, rate: number, from: Currency, to: Currency): Money {
  const numerator = BigInt(amount) * BigInt(rate) * 10n ** BigInt(to.digits);
  const denominator = RATE_SCALE_BIG * 10n ** BigInt(from.digits);
  return Number(divideRounded(numerator, denominator));
}

/** The rate of the reverse direction: 1 / rate, at the same scale. */
export function invertRate(rate: number): number {
  return Number(divideRounded(RATE_SCALE_BIG * RATE_SCALE_BIG, BigInt(rate)));
}

/** Combines a→b and b→c into a→c. */
export function chainRates(first: number, second: number): number {
  return Number(divideRounded(BigInt(first) * BigInt(second), RATE_SCALE_BIG));
}

/** The latest entry for exactly this direction on or before `date`. */
function latestDirect(rates: readonly ExchangeRate[], from: string, to: string, date: DayKey): ExchangeRate | undefined {
  let best: ExchangeRate | undefined;
  for (const rate of rates) {
    if (rate.from !== from || rate.to !== to || rate.date > date) continue;
    if (best === undefined || rate.date > best.date || (rate.date === best.date && rate.id > best.id)) best = rate;
  }
  return best;
}

export interface FoundRate {
  rate: number;
  /** The date of the oldest entry used, to show how fresh the rate is. */
  asOf: DayKey;
  /** The currencies passed through: [from, to] when direct, [from, via, to] when chained. */
  path: string[];
}

/** One step from → to: the direct entry or the reverse of an entry the other way, whichever is newer. */
function step(rates: readonly ExchangeRate[], from: string, to: string, date: DayKey): { rate: number; asOf: DayKey } | null {
  const direct = latestDirect(rates, from, to, date);
  const reverse = latestDirect(rates, to, from, date);
  if (direct !== undefined && (reverse === undefined || direct.date >= reverse.date)) return { rate: direct.rate, asOf: direct.date };
  if (reverse !== undefined) return { rate: invertRate(reverse.rate), asOf: reverse.date };
  return null;
}

export function findRate(rates: readonly ExchangeRate[], from: string, to: string, date: DayKey): FoundRate | null {
  if (from === to) return { rate: RATE_SCALE, asOf: date, path: [from] };
  const direct = step(rates, from, to, date);
  if (direct !== null) return { ...direct, path: [from, to] };
  // Through one other currency, choosing the route whose oldest rate is the newest.
  const others = new Set(rates.flatMap((rate) => [rate.from, rate.to]).filter((code) => code !== from && code !== to));
  let best: FoundRate | null = null;
  for (const via of [...others].sort()) {
    const first = step(rates, from, via, date);
    const second = step(rates, via, to, date);
    if (first === null || second === null) continue;
    const asOf = first.asOf < second.asOf ? first.asOf : second.asOf;
    if (best === null || asOf > best.asOf) best = { rate: chainRates(first.rate, second.rate), asOf, path: [from, via, to] };
  }
  return best;
}

/** Converts between two currency codes on a date, or null when no rate is known. */
export function convertOn(ledger: Pick<Ledger, 'rates'>, amount: Money, from: string, to: string, date: DayKey): Money | null {
  if (from === to || amount === 0) return amount;
  const source = findCurrency(from);
  const target = findCurrency(to);
  const found = findRate(ledger.rates, from, to, date);
  if (source === undefined || target === undefined || found === null) return null;
  return convertAmount(amount, found.rate, source, target);
}

export type RateDraft = Omit<ExchangeRate, 'id'>;

export function rateError(draft: RateDraft): string | null {
  if (findCurrency(draft.from) === undefined || findCurrency(draft.to) === undefined) return 'Choose two currencies.';
  if (draft.from === draft.to) return 'Choose two different currencies.';
  if (!isDayKey(draft.date)) return 'Enter the date as YYYY-MM-DD.';
  if (!Number.isSafeInteger(draft.rate) || draft.rate <= 0 || draft.rate > MAX_RATE) return 'Enter a rate above zero.';
  return null;
}

/** Adds a rate; one entered for the same pair and day replaces the earlier one. */
export function setRate(ledger: Ledger, draft: RateDraft, id: string): Ledger {
  const error = rateError(draft);
  if (error !== null) throw new Error(error);
  const kept = ledger.rates.filter(
    (rate) => !(rate.date === draft.date && ((rate.from === draft.from && rate.to === draft.to) || (rate.from === draft.to && rate.to === draft.from))),
  );
  return { ...ledger, rates: [...kept, { id, ...draft }] };
}

export function deleteRate(ledger: Ledger, id: string): Ledger {
  return { ...ledger, rates: ledger.rates.filter((rate) => rate.id !== id) };
}
