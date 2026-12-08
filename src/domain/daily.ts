/**
 * Spending day by day within a month, and the pace of the month: what has
 * gone so far, where the month is heading, and how much can still be spent
 * each day from what is left in the envelopes. Spending is net of refunds,
 * in the budget currency; transfers and income do not count.
 */
import { weekdayIndex } from './bills';
import { computeBudget } from './budget';
import { baseView } from './currency/convert';
import { DayKey, MonthKey, addDays, daysBetween, firstDayOf, lastDayOf, monthOf } from './date';
import { Money } from './money';
import { Ledger, Transaction } from './model';
import { categoryParts } from './splits';
import { isIncomeCategory } from './transactions';

export interface SpendingDay {
  date: DayKey;
  /** Spending minus refunds; negative on a day with more refunds than spending. */
  spent: Money;
  /** Transactions that counted. */
  transactions: Transaction[];
}

/** Net spending of one transaction: positive for spending, negative for refunds, zero otherwise. */
export function netSpending(ledger: Ledger, transaction: Transaction): Money {
  if (transaction.kind === 'transfer') return 0;
  let total = 0;
  for (const part of categoryParts(transaction)) {
    if (transaction.kind === 'expense') total += part.amount;
    else if (!isIncomeCategory(ledger, part.categoryId)) total -= part.amount;
  }
  return total;
}

/** Every day of the month that had spending or refunds, by date. */
export function dailySpending(original: Ledger, month: MonthKey): Map<DayKey, SpendingDay> {
  const ledger = baseView(original).ledger;
  const days = new Map<DayKey, SpendingDay>();
  for (const transaction of ledger.transactions) {
    if (monthOf(transaction.date) !== month) continue;
    const spent = netSpending(ledger, transaction);
    if (spent === 0) continue;
    let day = days.get(transaction.date);
    if (day === undefined) days.set(transaction.date, (day = { date: transaction.date, spent: 0, transactions: [] }));
    day.spent += spent;
    day.transactions.push(transaction);
  }
  return days;
}

export interface MonthPace {
  month: MonthKey;
  days: number;
  /** Days counted so far: through today in the running month, all of a past month, none of a future one. */
  elapsed: number;
  spent: Money;
  /** Spending per elapsed day, rounded down. */
  perDay: Money;
  /** The whole month at the pace so far, rounded half up; the actual total once the month is over. */
  projected: Money;
  /** Money left in envelopes that are not savings goals, counting only positive envelopes. */
  left: Money;
  /** Days from today through the end of the month, today included; zero outside the running month. */
  daysLeft: number;
  /** What can be spent each remaining day from `left`, rounded down; null outside the running month. */
  allowance: Money | null;
  /** Elapsed days without any spending. */
  noSpendDays: number;
  /** The elapsed day with the most spending, if any. */
  busiest: SpendingDay | null;
}

/** Days of the month up to and including today: all of a past month, none of a future one. */
export function elapsedDays(month: MonthKey, today: DayKey): number {
  const first = firstDayOf(month);
  const last = lastDayOf(month);
  if (today < first) return 0;
  return daysBetween(first, today > last ? last : today) + 1;
}

export function monthPace(ledger: Ledger, month: MonthKey, today: DayKey): MonthPace {
  const last = lastDayOf(month);
  const days = daysBetween(firstDayOf(month), last) + 1;
  const through = today > last ? last : today;
  const elapsed = elapsedDays(month, today);
  const running = elapsed > 0 && today <= last;

  const counted = [...dailySpending(ledger, month).values()].filter((day) => day.date <= through);
  const spent = counted.reduce((total, day) => total + day.spent, 0);
  const busiest = counted.reduce<SpendingDay | null>((best, day) => (day.spent > 0 && (best === null || day.spent > best.spent) ? day : best), null);
  const spendDays = counted.filter((day) => day.transactions.some((transaction) => transaction.kind === 'expense')).length;

  const goals = new Set(ledger.goals.map((goal) => goal.categoryId));
  const left = computeBudget(ledger, month)
    .envelopes.filter((envelope) => !goals.has(envelope.categoryId))
    .reduce((total, envelope) => total + Math.max(0, envelope.available), 0);
  const daysLeft = running ? daysBetween(today, last) + 1 : 0;

  return {
    month,
    days,
    elapsed,
    spent,
    perDay: elapsed > 0 ? Math.floor(spent / elapsed) : 0,
    projected: running ? Math.round((spent * days) / elapsed) : spent,
    left,
    daysLeft,
    allowance: running ? Math.floor(left / daysLeft) : null,
    noSpendDays: elapsed - spendDays,
    busiest,
  };
}

/** The share of `max` a day's spending fills, in steps of a quarter (0–4), for shading a calendar. */
export function intensity(spent: Money, max: Money): number {
  if (spent <= 0 || max <= 0) return 0;
  return Math.max(1, Math.min(4, Math.ceil((spent * 4) / max)));
}

/** Spending on each day of the week over the elapsed part of the month, Monday first, with how many of each weekday passed. */
export function weekdayAverages(ledger: Ledger, month: MonthKey, today: DayKey): { spent: Money; count: number; average: Money }[] {
  const daily = dailySpending(ledger, month);
  const rows = Array.from({ length: 7 }, () => ({ spent: 0, count: 0, average: 0 }));
  const elapsed = elapsedDays(month, today);
  for (let index = 0; index < elapsed; index++) {
    const day = addDays(firstDayOf(month), index);
    const row = rows[weekdayIndex(day)];
    row.count += 1;
    row.spent += daily.get(day)?.spent ?? 0;
  }
  return rows.map((row) => ({ ...row, average: row.count === 0 ? 0 : Math.floor(row.spent / row.count) }));
}

export interface EnvelopePace {
  categoryId: string;
  /** Carried in plus assigned this month. */
  budgeted: Money;
  /** Net spending from the envelope through today. */
  spent: Money;
  /** The whole month's spending at the pace so far, rounded half up. */
  projected: Money;
  /** What the envelope would end the month with at that pace; negative here. */
  projectedLeft: Money;
  /** The day the envelope would reach zero at that pace. */
  runsOutOn: DayKey;
}

/**
 * Envelopes in the running month that still have money but, at the pace of
 * spending so far, will run out before the month ends; soonest first.
 * Envelopes already below zero are left out: they are overspent, not at risk.
 */
export function envelopesAtRisk(original: Ledger, month: MonthKey, today: DayKey): EnvelopePace[] {
  const elapsed = elapsedDays(month, today);
  const last = lastDayOf(month);
  if (elapsed === 0 || today > last) return [];
  const ledger = baseView(original).ledger;
  const days = daysBetween(firstDayOf(month), last) + 1;
  const spentBy = new Map<string, Money>();
  for (const transaction of ledger.transactions) {
    if (monthOf(transaction.date) !== month || transaction.date > today || transaction.kind === 'transfer') continue;
    for (const part of categoryParts(transaction)) {
      if (transaction.kind === 'income' && isIncomeCategory(ledger, part.categoryId)) continue;
      spentBy.set(part.categoryId, (spentBy.get(part.categoryId) ?? 0) + (transaction.kind === 'expense' ? part.amount : -part.amount));
    }
  }
  const risks: EnvelopePace[] = [];
  for (const envelope of computeBudget(original, month).envelopes) {
    const spent = spentBy.get(envelope.categoryId) ?? 0;
    const budgeted = envelope.carried + envelope.assigned;
    if (spent <= 0 || budgeted - spent < 0) continue;
    const projected = Math.round((spent * days) / elapsed);
    if (projected <= budgeted) continue;
    // The first day whose running total at this pace passes the budget.
    const day = Math.max(elapsed, Math.ceil((budgeted * elapsed) / spent));
    risks.push({ categoryId: envelope.categoryId, budgeted, spent, projected, projectedLeft: budgeted - projected, runsOutOn: addDays(firstDayOf(month), day - 1) });
  }
  return risks.sort((a, b) => (a.runsOutOn < b.runsOutOn ? -1 : a.runsOutOn > b.runsOutOn ? 1 : a.projectedLeft - b.projectedLeft));
}
