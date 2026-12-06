/**
 * Spending that stands out: envelopes far above their usual month, payments far
 * above what a payee usually charges, and the same charge twice in a few days.
 * Amounts are compared in the budget currency.
 */
import { baseView } from '../currency/convert';
import { DayKey, MonthKey, addDays, addMonths, daysBetween, firstDayOf, lastDayOf } from '../date';
import { findCurrency, Money } from '../money';
import { Ledger, Transaction } from '../model';
import { normalizePayee } from '../import/rules';
import { median, robustScore, totalsBetween } from './stats';

/** How far above typical counts as unusual, in robust standard deviations. */
export const UNUSUAL_SCORE = 3.5;

/** Differences smaller than this many whole currency units are not worth a mention. */
export const MINIMUM_UNITS = 20;

export function minimumDifference(ledger: Pick<Ledger, 'settings'>): Money {
  return MINIMUM_UNITS * 10 ** (findCurrency(ledger.settings.currency)?.digits ?? 2);
}

export interface CategoryAnomaly {
  categoryId: string;
  month: MonthKey;
  spent: Money;
  /** The median of the months before; zero for spending that is new. */
  typical: Money;
  /** Spending in each month before, oldest first. */
  history: Money[];
  isNew: boolean;
}

/**
 * Envelopes whose spending in `month` is well above their median over the
 * `lookback` months before. Needs at least three months of history; envelopes
 * with no spending before are reported as new once above the minimum.
 */
export function unusualCategories(original: Ledger, month: MonthKey, lookback = 6): CategoryAnomaly[] {
  const ledger = baseView(original).ledger;
  const minimum = minimumDifference(ledger);
  const months = Array.from({ length: lookback }, (_, index) => addMonths(month, index - lookback));
  const first = original.transactions.reduce<DayKey | null>((earliest, item) => (earliest === null || item.date < earliest ? item.date : earliest), null);
  // Months before the first transaction say nothing about what is usual.
  const known = months.filter((earlier) => first !== null && lastDayOf(earlier) >= first);
  if (known.length < 3) return [];
  const past = known.map((earlier) => totalsBetween(ledger, firstDayOf(earlier), lastDayOf(earlier)).spending);
  const now = totalsBetween(ledger, firstDayOf(month), lastDayOf(month)).spending;

  const anomalies: CategoryAnomaly[] = [];
  for (const [categoryId, spent] of now) {
    const history = past.map((totals) => Math.max(0, totals.get(categoryId) ?? 0));
    const typical = median(history);
    if (spent - typical < minimum) continue;
    const isNew = history.every((amount) => amount === 0);
    // An envelope that was empty in most months has no usual amount to stand out from.
    if (!isNew && typical === 0) continue;
    if (isNew || robustScore(spent, history) >= UNUSUAL_SCORE) {
      anomalies.push({ categoryId, month, spent, typical: Math.round(typical), history, isNew });
    }
  }
  return anomalies.sort((a, b) => b.spent - b.typical - (a.spent - a.typical) || a.categoryId.localeCompare(b.categoryId));
}

export type TransactionFlag =
  /** Far above what this payee usually charges. */
  | { kind: 'payee'; typical: Money }
  /** The same payee and amount again within a few days. */
  | { kind: 'repeat'; otherId: string };

export interface TransactionAnomaly {
  transaction: Transaction;
  /** The amount in the budget currency. */
  amount: Money;
  flag: TransactionFlag;
}

/** Days within which the same charge twice looks like a mistake. */
export const REPEAT_DAYS = 3;

/** Unusual spending between two days, newest first. */
export function unusualTransactions(original: Ledger, from: DayKey, to: DayKey): TransactionAnomaly[] {
  const ledger = baseView(original).ledger;
  const minimum = minimumDifference(ledger);
  const byPayee = new Map<string, Transaction[]>();
  for (const transaction of ledger.transactions) {
    if (transaction.kind !== 'expense') continue;
    const key = normalizePayee(transaction.payee);
    if (key === '') continue;
    byPayee.set(key, [...(byPayee.get(key) ?? []), transaction]);
  }

  const found: TransactionAnomaly[] = [];
  for (const series of byPayee.values()) {
    series.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id.localeCompare(b.id)));
    series.forEach((transaction, index) => {
      if (transaction.date < from || transaction.date > to) return;
      const earlier = series.slice(0, index).filter((item) => item.date >= addDays(transaction.date, -365));
      const repeat = earlier.find(
        (item) => item.amount === transaction.amount && item.accountId === transaction.accountId && daysBetween(item.date, transaction.date) <= REPEAT_DAYS,
      );
      if (repeat !== undefined && transaction.recurringId === undefined) {
        found.push({ transaction: originalOf(original, transaction), amount: transaction.amount, flag: { kind: 'repeat', otherId: repeat.id } });
        return;
      }
      if (earlier.length < 3) return;
      const amounts = earlier.map((item) => item.amount);
      const typical = median(amounts);
      if (transaction.amount - typical >= minimum && transaction.amount >= typical * 1.5 && robustScore(transaction.amount, amounts) >= UNUSUAL_SCORE) {
        found.push({ transaction: originalOf(original, transaction), amount: transaction.amount, flag: { kind: 'payee', typical: Math.round(typical) } });
      }
    });
  }
  return found.sort((a, b) => (a.transaction.date > b.transaction.date ? -1 : a.transaction.date < b.transaction.date ? 1 : a.transaction.id.localeCompare(b.transaction.id)));
}

/** The transaction as entered, in its own currency, for display and editing. */
function originalOf(ledger: Ledger, converted: Transaction): Transaction {
  return ledger.transactions.find((item) => item.id === converted.id) ?? converted;
}
