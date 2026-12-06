/**
 * Finds payments that repeat on a schedule (streaming, gym, insurance) from the
 * transaction history, including ones no recurring rule tracks yet, and notices
 * when their price changes.
 */
import { accountCurrency } from '../currency/convert';
import { convertOn } from '../currency/rates';
import { DayKey, addDays, dayParts, daysBetween } from '../date';
import { normalizePayee } from '../import/rules';
import { Money } from '../money';
import { Frequency, Ledger, Transaction } from '../model';
import { RecurringDraft, occurrence } from '../recurring';
import { median } from './stats';

export type Cadence = 'weekly' | 'monthly' | 'quarterly' | 'yearly';

interface CadenceRule {
  cadence: Cadence;
  /** Allowed gaps between payments, in days. */
  min: number;
  max: number;
  perYear: number;
  /** Days after the expected date before the payment counts as stopped. */
  grace: number;
  /** Payments needed before the pattern is believed. */
  needed: number;
}

const CADENCES: readonly CadenceRule[] = [
  { cadence: 'weekly', min: 6, max: 8, perYear: 52, grace: 4, needed: 4 },
  { cadence: 'monthly', min: 26, max: 35, perYear: 12, grace: 10, needed: 3 },
  { cadence: 'quarterly', min: 84, max: 98, perYear: 4, grace: 20, needed: 3 },
  { cadence: 'yearly', min: 350, max: 380, perYear: 1, grace: 30, needed: 2 },
];

/** How far an amount may stray from the usual one and still be the same subscription. */
const AMOUNT_TOLERANCE = 0.25;

export interface Subscription {
  /** The normalized payee and the account, which together identify the series. */
  key: string;
  payee: string;
  accountId: string;
  categoryId?: string;
  cadence: Cadence;
  /** The latest amount, in the account's currency. */
  amount: Money;
  /** The amount before the latest price change, if the price changed. */
  previousAmount?: Money;
  count: number;
  first: DayKey;
  last: DayKey;
  next: DayKey;
  /** Yearly cost at the latest amount, in the budget currency; null without an exchange rate. */
  yearly: Money | null;
  /** False when the next payment is overdue by more than the grace period. */
  active: boolean;
  /** The recurring rule that creates these payments, if one does. */
  ruleId?: string;
  transactionIds: string[];
}

export function frequencyFor(cadence: Cadence, last: DayKey): Frequency {
  const { month, day } = dayParts(last);
  switch (cadence) {
    case 'weekly':
      return { kind: 'weekly', every: 1 };
    case 'monthly':
      return { kind: 'monthly', every: 1, day };
    case 'quarterly':
      return { kind: 'monthly', every: 3, day };
    case 'yearly':
      return { kind: 'yearly', month, day };
  }
}

/** Fits a cadence to a run of payments, or returns null when they are not regular. */
function fit(dates: readonly DayKey[]): CadenceRule | null {
  if (dates.length < 2) return null;
  const gaps = dates.slice(1).map((date, index) => daysBetween(dates[index], date));
  const typical = median(gaps);
  const rule = CADENCES.find((item) => typical >= item.min && typical <= item.max);
  if (rule === undefined || dates.length < rule.needed) return null;
  // One missed or late payment is fine; a pattern that is mostly irregular is not.
  const regular = gaps.filter((gap) => gap >= rule.min && gap <= rule.max).length;
  return regular >= Math.ceil(gaps.length * 0.75) ? rule : null;
}

export function detectSubscriptions(ledger: Ledger, today: DayKey): Subscription[] {
  const groups = new Map<string, Transaction[]>();
  for (const transaction of ledger.transactions) {
    if (transaction.kind !== 'expense' || transaction.date > today) continue;
    const payee = normalizePayee(transaction.payee);
    if (payee === '') continue;
    const key = `${payee}|${transaction.accountId}`;
    groups.set(key, [...(groups.get(key) ?? []), transaction]);
  }

  const found: Subscription[] = [];
  for (const [key, all] of groups) {
    const series = [...all].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    // Payments far from the usual amount are other purchases from the same payee.
    const usual = median(series.slice(-6).map((item) => item.amount));
    const matching = series.filter((item) => Math.abs(item.amount - usual) <= usual * AMOUNT_TOLERANCE);
    // Several payments on one day count once.
    const payments = matching.filter((item, index) => index === 0 || item.date !== matching[index - 1].date);
    const rule = fit(payments.map((item) => item.date));
    if (rule === null) continue;

    const latest = payments[payments.length - 1];
    const before = payments.length > 1 ? payments[payments.length - 2] : undefined;
    const next = occurrence(frequencyFor(rule.cadence, latest.date), latest.date, 1);
    const currency = accountCurrency(ledger, ledger.accounts.find((account) => account.id === latest.accountId));
    const subscription: Subscription = {
      key,
      payee: latest.payee,
      accountId: latest.accountId,
      cadence: rule.cadence,
      amount: latest.amount,
      count: payments.length,
      first: payments[0].date,
      last: latest.date,
      next,
      yearly: convertOn(ledger, latest.amount * rule.perYear, currency, ledger.settings.currency, today),
      active: today <= addDays(next, rule.grace),
      transactionIds: payments.map((item) => item.id),
    };
    if (latest.categoryId !== undefined) subscription.categoryId = latest.categoryId;
    if (before !== undefined && before.amount !== latest.amount) subscription.previousAmount = before.amount;
    // Tracked when a rule created these payments, or when a rule for the same payee and account will create the next ones.
    const createdBy = [...payments].reverse().find((item) => item.recurringId !== undefined)?.recurringId;
    const tracking =
      ledger.recurring.find((item) => item.id === createdBy) ??
      ledger.recurring.find(
        (item) =>
          item.template.kind === 'expense' &&
          item.template.accountId === latest.accountId &&
          normalizePayee(item.template.payee) === normalizePayee(latest.payee) &&
          (item.end === undefined || item.end >= today),
      );
    if (tracking !== undefined) subscription.ruleId = tracking.id;
    found.push(subscription);
  }
  return found.sort((a, b) => Number(b.active) - Number(a.active) || (b.yearly ?? 0) - (a.yearly ?? 0) || a.key.localeCompare(b.key));
}

/** Total yearly cost of the active subscriptions, in the budget currency, leaving out any without a rate. */
export function yearlyTotal(subscriptions: readonly Subscription[]): Money {
  return subscriptions.filter((item) => item.active).reduce((total, item) => total + (item.yearly ?? 0), 0);
}

/** A recurring rule that would enter the subscription from its next payment on. */
export function recurringFor(ledger: Ledger, subscription: Subscription): RecurringDraft {
  const latest = ledger.transactions.find((item) => item.id === subscription.transactionIds[subscription.transactionIds.length - 1])!;
  return {
    template: {
      kind: 'expense',
      amount: subscription.amount,
      accountId: subscription.accountId,
      ...(latest.splits !== undefined ? { splits: latest.splits } : { categoryId: latest.categoryId }),
      payee: subscription.payee,
      note: '',
      ...(latest.tags !== undefined ? { tags: latest.tags } : {}),
    },
    frequency: frequencyFor(subscription.cadence, subscription.last),
    start: subscription.next,
  };
}
