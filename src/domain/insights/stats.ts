/**
 * Robust statistics for spotting unusual amounts. The median and the median
 * absolute deviation ignore a single huge month, which a mean and standard
 * deviation would not.
 */
import { DayKey } from '../date';
import { Money } from '../money';
import { Ledger, Transaction } from '../model';
import { categoryParts } from '../splits';
import { isIncomeCategory } from '../transactions';

export function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/** Median absolute deviation from the median. */
export function medianDeviation(values: readonly number[]): number {
  const center = median(values);
  return median(values.map((value) => Math.abs(value - center)));
}

/** Scales the median deviation so it matches a standard deviation for normally spread data. */
const MAD_SCALE = 1.4826;

/**
 * How many (robust) standard deviations `value` lies above the typical value of
 * `history`. Infinity when the history never varies and the value differs.
 */
export function robustScore(value: number, history: readonly number[]): number {
  const center = median(history);
  const spread = medianDeviation(history) * MAD_SCALE;
  if (spread === 0) return value === center ? 0 : value > center ? Infinity : -Infinity;
  return (value - center) / spread;
}

export interface Totals {
  income: Money;
  /** Net spending per category: spending minus refunds. */
  spending: Map<string, Money>;
}

/** Income and net spending per category between two days, in the ledger's amounts. */
export function totalsBetween(ledger: Ledger, from: DayKey, to: DayKey): Totals {
  const totals: Totals = { income: 0, spending: new Map() };
  for (const transaction of ledger.transactions) {
    if (transaction.date < from || transaction.date > to) continue;
    addTransaction(ledger, totals, transaction);
  }
  return totals;
}

function addTransaction(ledger: Ledger, totals: Totals, transaction: Transaction) {
  if (transaction.kind === 'transfer') return;
  for (const part of categoryParts(transaction)) {
    if (transaction.kind === 'income' && isIncomeCategory(ledger, part.categoryId)) {
      totals.income += part.amount;
      continue;
    }
    const delta = transaction.kind === 'expense' ? part.amount : -part.amount;
    totals.spending.set(part.categoryId, (totals.spending.get(part.categoryId) ?? 0) + delta);
  }
}

export function totalSpending(totals: Totals): Money {
  let total = 0;
  for (const amount of totals.spending.values()) total += amount;
  return total;
}
