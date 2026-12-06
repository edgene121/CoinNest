/**
 * This month against last month, envelope by envelope. While a month is still
 * running it is compared with the same days of the month before, so the tenth
 * of March is not measured against all of February.
 */
import { baseView } from '../currency/convert';
import { DayKey, MonthKey, addMonths, dayParts, firstDayOf, lastDayOf, monthOf } from '../date';
import { Money } from '../money';
import { Ledger } from '../model';
import { Totals, totalSpending, totalsBetween } from './stats';

export interface CategoryChange {
  categoryId: string;
  current: Money;
  previous: Money;
  /** Average of the three full months before the compared month. */
  average: Money;
  change: Money;
}

export interface MonthComparison {
  month: MonthKey;
  previousMonth: MonthKey;
  /** Set when the month is still running: both months are counted up to this day of the month. */
  throughDay?: number;
  income: { current: Money; previous: Money };
  spending: { current: Money; previous: Money };
  /** Share of income not spent, in basis points; null without income. */
  savingsRate: { current: number | null; previous: number | null };
  /** Largest changes first. */
  categories: CategoryChange[];
}

/** The days of `month` compared, cut at `throughDay` when given. */
function range(month: MonthKey, throughDay?: number): { from: DayKey; to: DayKey } {
  const last = lastDayOf(month);
  if (throughDay === undefined || throughDay >= dayParts(last).day) return { from: firstDayOf(month), to: last };
  return { from: firstDayOf(month), to: `${month}-${String(throughDay).padStart(2, '0')}` };
}

export function savingsRate(income: Money, spending: Money): number | null {
  return income <= 0 ? null : Math.round(((income - spending) * 10_000) / income);
}

export function compareMonths(original: Ledger, month: MonthKey, today: DayKey): MonthComparison {
  const ledger = baseView(original).ledger;
  const previousMonth = addMonths(month, -1);
  const running = monthOf(today) === month && today < lastDayOf(month);
  const throughDay = running ? dayParts(today).day : undefined;
  const now = range(month, throughDay);
  const before = range(previousMonth, throughDay);
  const current = totalsBetween(ledger, now.from, now.to);
  const previous = totalsBetween(ledger, before.from, before.to);
  const history: Totals[] = [1, 2, 3].map((back) => {
    const earlier = addMonths(month, -back);
    return totalsBetween(ledger, firstDayOf(earlier), lastDayOf(earlier));
  });

  const ids = new Set([...current.spending.keys(), ...previous.spending.keys()]);
  const categories = [...ids]
    .map((categoryId): CategoryChange => {
      const currentAmount = current.spending.get(categoryId) ?? 0;
      const previousAmount = previous.spending.get(categoryId) ?? 0;
      const average = Math.round(history.reduce((total, totals) => total + (totals.spending.get(categoryId) ?? 0), 0) / history.length);
      return { categoryId, current: currentAmount, previous: previousAmount, average, change: currentAmount - previousAmount };
    })
    .filter((row) => row.current !== 0 || row.previous !== 0)
    .sort((a, b) => Math.abs(b.change) - Math.abs(a.change) || a.categoryId.localeCompare(b.categoryId));

  const spending = { current: totalSpending(current), previous: totalSpending(previous) };
  return {
    month,
    previousMonth,
    ...(throughDay !== undefined ? { throughDay } : {}),
    income: { current: current.income, previous: previous.income },
    spending,
    savingsRate: { current: savingsRate(current.income, spending.current), previous: savingsRate(previous.income, spending.previous) },
    categories,
  };
}
