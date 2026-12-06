/**
 * How much each envelope is expected to spend, and from which account. The
 * forecast uses what is assigned to an envelope for the month; months nothing is
 * assigned to yet repeat this month's assignment, and envelopes never assigned
 * anything use their average over the last three months.
 */
import { expenseCategories } from '../budget';
import { baseView } from '../currency/convert';
import { DayKey, MonthKey, addDays, addMonths, monthOf } from '../date';
import { Money } from '../money';
import { Account, Ledger } from '../model';
import { categoryParts } from '../splits';
import { isIncomeCategory } from '../transactions';

/** Envelopes the forecast spends from: visible spending envelopes that are not savings goals. */
export function budgetCategoryIds(ledger: Ledger): string[] {
  const goals = new Set(ledger.goals.map((goal) => goal.categoryId));
  return expenseCategories(ledger)
    .filter((category) => !category.hidden && !goals.has(category.id))
    .map((category) => category.id);
}

interface History {
  today: DayKey;
  /** Net spending (spending minus refunds) per `month|category`, in the budget currency, up to today. */
  spent: Map<string, Money>;
  /** Spending transactions in the last 90 days per category, then per account. */
  recentUse: Map<string, Map<string, number>>;
  /** Spending transactions in the last 90 days per account. */
  accountUse: Map<string, number>;
}

const histories = new WeakMap<Ledger, History>();

function history(ledger: Ledger, today: DayKey): History {
  const cached = histories.get(ledger);
  if (cached !== undefined && cached.today === today) return cached;
  const view = baseView(ledger).ledger;
  const spent = new Map<string, Money>();
  for (const transaction of view.transactions) {
    if (transaction.date > today || transaction.kind === 'transfer') continue;
    for (const part of categoryParts(transaction)) {
      if (isIncomeCategory(ledger, part.categoryId)) continue;
      const key = `${monthOf(transaction.date)}|${part.categoryId}`;
      spent.set(key, (spent.get(key) ?? 0) + (transaction.kind === 'expense' ? part.amount : -part.amount));
    }
  }
  const since = addDays(today, -90);
  const recentUse = new Map<string, Map<string, number>>();
  const accountUse = new Map<string, number>();
  for (const transaction of ledger.transactions) {
    if (transaction.kind !== 'expense' || transaction.date <= since || transaction.date > today) continue;
    accountUse.set(transaction.accountId, (accountUse.get(transaction.accountId) ?? 0) + 1);
    for (const part of categoryParts(transaction)) {
      const row = recentUse.get(part.categoryId) ?? new Map<string, number>();
      row.set(transaction.accountId, (row.get(transaction.accountId) ?? 0) + 1);
      recentUse.set(part.categoryId, row);
    }
  }
  const result = { today, spent, recentUse, accountUse };
  histories.set(ledger, result);
  return result;
}

/** Net spending in an envelope during a month, up to today. */
export function spentIn(ledger: Ledger, categoryId: string, month: MonthKey, today: DayKey): Money {
  return history(ledger, today).spent.get(`${month}|${categoryId}`) ?? 0;
}

/** Average monthly spending over the three months before this one, never below zero. */
export function averageSpending(ledger: Ledger, categoryId: string, today: DayKey): Money {
  const current = monthOf(today);
  let total = 0;
  for (let back = 1; back <= 3; back++) total += spentIn(ledger, categoryId, addMonths(current, -back), today);
  return Math.max(0, Math.round(total / 3));
}

/** What the envelope is expected to spend in `month`, minus what it already spent if that is the current month. */
export function expectedSpending(ledger: Ledger, categoryId: string, month: MonthKey, today: DayKey): Money {
  const current = monthOf(today);
  const target =
    ledger.assignments[month]?.[categoryId] ??
    (month > current ? ledger.assignments[current]?.[categoryId] : undefined) ??
    averageSpending(ledger, categoryId, today);
  if (month !== current) return Math.max(0, target);
  return Math.max(0, target - Math.max(0, spentIn(ledger, categoryId, current, today)));
}

const usable = (account: Account) => !account.closed && account.kind !== 'loan';
const FALLBACK_ORDER: readonly Account['kind'][] = ['bank', 'card', 'cash', 'savings'];

/**
 * The account an envelope's spending is expected to come from: the one used
 * most for it in the last 90 days, else the one used most for any spending,
 * else the first bank, card, cash or savings account.
 */
export function spendingAccount(ledger: Ledger, categoryId: string, today: DayKey): string | undefined {
  const { recentUse, accountUse } = history(ledger, today);
  const open = new Set(ledger.accounts.filter(usable).map((account) => account.id));
  const busiest = (counts: Map<string, number> | undefined) =>
    [...(counts ?? [])].filter(([id]) => open.has(id)).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0];
  return (
    busiest(recentUse.get(categoryId)) ??
    busiest(accountUse) ??
    FALLBACK_ORDER.map((kind) => ledger.accounts.find((account) => usable(account) && account.kind === kind)?.id).find((id) => id !== undefined)
  );
}
