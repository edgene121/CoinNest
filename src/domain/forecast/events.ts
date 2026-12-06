/**
 * Everything the forecast expects to happen after today: transactions already
 * entered with a future date, recurring rules, planned one-off items and, when
 * enabled, the money still assigned to envelopes, spread over the days it is
 * likely to be spent.
 */
import { DayKey, MonthKey, addDays, addMonths, daysBetween, firstDayOf, lastDayOf, monthOf } from '../date';
import { accountCurrency } from '../currency/convert';
import { convertOn } from '../currency/rates';
import { Money, allocate } from '../money';
import { Ledger, Transaction } from '../model';
import { occurrencesBetween } from '../recurring';
import { categoryParts } from '../splits';
import { accountEffects, isIncomeCategory, templateError } from '../transactions';
import { budgetCategoryIds, expectedSpending, spendingAccount } from './spending';

export type EventSource = 'scheduled' | 'recurring' | 'planned' | 'budget';

export interface ForecastEvent {
  date: DayKey;
  source: EventSource;
  /** The transaction, recurring rule or planned item; for budgeted spending, the account. */
  sourceId: string;
  label: string;
  /** What happens to each account, in that account's currency. */
  effects: { accountId: string; delta: Money }[];
}

/** Budgeted spending still expected in one envelope during the forecast. */
export interface BudgetLine {
  month: MonthKey;
  categoryId: string;
  accountId: string;
  /** In the budget currency. */
  amount: Money;
}

export interface ForecastInputs {
  events: ForecastEvent[];
  budgetLines: BudgetLine[];
  /** Currencies whose amounts were left out because no exchange rate was found. */
  missingRates: string[];
}

const SOURCE_ORDER: Record<EventSource, number> = { scheduled: 0, recurring: 1, planned: 2, budget: 3 };

export function forecastEvents(ledger: Ledger, today: DayKey, to: DayKey): ForecastInputs {
  const from = addDays(today, 1);
  const base = ledger.settings.currency;
  const missing = new Set<string>();
  const currencyOf = (accountId: string) => accountCurrency(ledger, ledger.accounts.find((account) => account.id === accountId));
  const convert = (amount: Money, fromCurrency: string, toCurrency: string): Money | null => {
    const converted = convertOn(ledger, amount, fromCurrency, toCurrency, today);
    if (converted === null) missing.add(fromCurrency === base ? toCurrency : fromCurrency);
    return converted;
  };

  /** Spending already accounted for per month and envelope, in the budget currency. */
  const committed = new Map<string, Money>();
  const commit = (transaction: Omit<Transaction, 'id'>) => {
    if (transaction.kind !== 'expense') return;
    for (const part of categoryParts(transaction)) {
      const amount = convert(part.amount, currencyOf(transaction.accountId), base);
      if (amount === null) continue;
      const key = `${monthOf(transaction.date)}|${part.categoryId}`;
      committed.set(key, (committed.get(key) ?? 0) + amount);
    }
  };

  const events: ForecastEvent[] = [];
  for (const transaction of ledger.transactions) {
    if (transaction.date < from || transaction.date > to) continue;
    commit(transaction);
    events.push({ date: transaction.date, source: 'scheduled', sourceId: transaction.id, label: labelOf(ledger, transaction), effects: accountEffects(transaction) });
  }
  for (const rule of ledger.recurring) {
    // Rules that can no longer be applied are skipped, as when transactions are generated.
    if (templateError(ledger, rule.template) !== null) continue;
    for (const date of occurrencesBetween(rule, from, to)) {
      const transaction = { ...rule.template, id: rule.id, date };
      commit(transaction);
      events.push({ date, source: 'recurring', sourceId: rule.id, label: labelOf(ledger, transaction), effects: accountEffects(transaction) });
    }
  }
  for (const item of ledger.planned) {
    if (item.date < from || item.date > to) continue;
    if (item.categoryId !== undefined) commit({ ...item, categoryId: item.categoryId, payee: item.note });
    events.push({
      date: item.date,
      source: 'planned',
      sourceId: item.id,
      label: item.note !== '' ? item.note : item.kind === 'income' ? 'Planned income' : 'Planned spending',
      effects: [{ accountId: item.accountId, delta: item.kind === 'income' ? item.amount : -item.amount }],
    });
  }

  const budgetLines = ledger.forecast.budgetSpending ? budgetSpendingLines(ledger, today, to, committed) : [];
  events.push(...spreadBudget(ledger, budgetLines, today, to, (amount, accountId) => convert(amount, base, currencyOf(accountId))));

  events.sort((a, b) => (a.date !== b.date ? (a.date < b.date ? -1 : 1) : SOURCE_ORDER[a.source] - SOURCE_ORDER[b.source]));
  return { events, budgetLines, missingRates: [...missing].sort() };
}

function labelOf(ledger: Ledger, transaction: Omit<Transaction, 'id'>): string {
  if (transaction.payee !== '') return transaction.payee;
  if (transaction.kind === 'transfer') return 'Transfer';
  const parts = categoryParts(transaction);
  const name = ledger.categories.find((category) => category.id === parts[0]?.categoryId)?.name;
  return name === undefined ? (transaction.kind === 'income' ? 'Income' : 'Spending') : parts.length > 1 ? `${name} and more` : name;
}

/** The days of `month` the forecast covers: from tomorrow in the current month, and up to `to`. */
export function windowIn(month: MonthKey, today: DayKey, to: DayKey): { first: DayKey; last: DayKey; days: number; ofPeriod: number } | null {
  const first = month === monthOf(today) ? addDays(today, 1) : firstDayOf(month);
  const periodEnd = lastDayOf(month);
  const last = periodEnd < to ? periodEnd : to;
  if (first > last) return null;
  return { first, last, days: daysBetween(first, last) + 1, ofPeriod: daysBetween(first, periodEnd) + 1 };
}

function budgetSpendingLines(ledger: Ledger, today: DayKey, to: DayKey, committed: Map<string, Money>): BudgetLine[] {
  const lines: BudgetLine[] = [];
  const current = monthOf(today);
  for (let month = current; month <= monthOf(to); month = addMonths(month, 1)) {
    const window = windowIn(month, today, to);
    if (window === null) continue;
    for (const categoryId of budgetCategoryIds(ledger)) {
      if (isIncomeCategory(ledger, categoryId)) continue;
      const left = expectedSpending(ledger, categoryId, month, today) - (committed.get(`${month}|${categoryId}`) ?? 0);
      if (left <= 0) continue;
      // Only the part of the month inside the forecast counts.
      const amount = Math.round((left * window.days) / window.ofPeriod);
      const accountId = spendingAccount(ledger, categoryId, today);
      if (amount > 0 && accountId !== undefined) lines.push({ month, categoryId, accountId, amount });
    }
  }
  return lines;
}

/** Spreads each month's budgeted spending evenly over its days, one event per account and day. */
function spreadBudget(
  ledger: Ledger,
  lines: readonly BudgetLine[],
  today: DayKey,
  to: DayKey,
  convert: (amount: Money, accountId: string) => Money | null,
): ForecastEvent[] {
  const totals = new Map<string, Money>();
  for (const line of lines) totals.set(`${line.month}|${line.accountId}`, (totals.get(`${line.month}|${line.accountId}`) ?? 0) + line.amount);
  const events: ForecastEvent[] = [];
  for (const [key, total] of totals) {
    const [month, accountId] = key.split('|');
    const window = windowIn(month, today, to)!;
    const amount = convert(total, accountId);
    if (amount === null) continue;
    const name = ledger.accounts.find((account) => account.id === accountId)?.name ?? '';
    allocate(amount, new Array<number>(window.days).fill(1)).forEach((share, index) => {
      if (share === 0) return;
      events.push({
        date: addDays(window.first, index),
        source: 'budget',
        sourceId: accountId,
        label: `Budgeted spending from ${name}`,
        effects: [{ accountId, delta: -share }],
      });
    });
  }
  return events;
}
