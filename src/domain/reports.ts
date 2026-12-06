/**
 * Reports. Transfers never count as income or spending; refunds (income in a
 * spending category) reduce that category's spending rather than adding income.
 */
import { baseView, convertedBalances } from './currency/convert';
import { MonthKey, addMonths, lastDayOf, monthOf, monthRange } from './date';
import { Money, allocate, sum } from './money';
import { Ledger } from './model';
import { isIncomeCategory } from './transactions';

export interface CategorySpending {
  categoryId: string;
  /** Spending minus refunds; only categories where this is above zero are listed. */
  spent: Money;
  /** Share of the month's spending in basis points; the shares add up to exactly 10,000. */
  share: number;
}

export function spendingByCategory(original: Ledger, month: MonthKey): CategorySpending[] {
  const ledger = baseView(original).ledger;
  const totals = new Map<string, Money>();
  for (const transaction of ledger.transactions) {
    if (transaction.kind === 'transfer' || transaction.categoryId === undefined || monthOf(transaction.date) !== month) {
      continue;
    }
    if (transaction.kind === 'income' && isIncomeCategory(ledger, transaction.categoryId)) continue;
    const delta = transaction.kind === 'expense' ? transaction.amount : -transaction.amount;
    totals.set(transaction.categoryId, (totals.get(transaction.categoryId) ?? 0) + delta);
  }
  const rows = [...totals.entries()]
    .filter(([, spent]) => spent > 0)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const shares = allocate(10_000, rows.map(([, spent]) => spent));
  return rows.map(([categoryId, spent], index) => ({ categoryId, spent, share: shares[index] }));
}

export interface CashFlowMonth {
  month: MonthKey;
  income: Money;
  /** Spending net of refunds. */
  spending: Money;
  net: Money;
}

/** Income against spending for each month from `from` through `to`. */
export function cashFlow(original: Ledger, from: MonthKey, to: MonthKey): CashFlowMonth[] {
  const ledger = baseView(original).ledger;
  const rows = new Map(monthRange(from, to).map((month) => [month, { month, income: 0, spending: 0, net: 0 }]));
  for (const transaction of ledger.transactions) {
    const row = rows.get(monthOf(transaction.date));
    if (row === undefined || transaction.kind === 'transfer' || transaction.categoryId === undefined) continue;
    if (transaction.kind === 'expense') row.spending += transaction.amount;
    else if (isIncomeCategory(ledger, transaction.categoryId)) row.income += transaction.amount;
    else row.spending -= transaction.amount;
  }
  return [...rows.values()].map((row) => ({ ...row, net: row.income - row.spending }));
}

export interface CashFlowSummary {
  income: Money;
  spending: Money;
  net: Money;
  /** Average monthly figures, rounded down to whole minor units. */
  averageIncome: Money;
  averageSpending: Money;
  /** Net as a share of income in basis points; null without income. */
  savingsRate: number | null;
}

export function summarizeCashFlow(months: readonly CashFlowMonth[]): CashFlowSummary {
  const income = sum(months.map((row) => row.income));
  const spending = sum(months.map((row) => row.spending));
  const count = Math.max(1, months.length);
  return {
    income,
    spending,
    net: income - spending,
    averageIncome: Math.floor(income / count),
    averageSpending: Math.floor(spending / count),
    savingsRate: income > 0 ? Math.round(((income - spending) * 10_000) / income) : null,
  };
}

export interface NetWorthPoint {
  month: MonthKey;
  /** Sum of accounts with a positive balance at the end of the month. */
  assets: Money;
  /** Sum of accounts with a negative balance, as a positive number. */
  debts: Money;
  netWorth: Money;
}

/**
 * Balances at the end of each month from `from` through `to`, in the budget
 * currency at each month end's rate. Closed accounts still count while they held
 * money; balances without a rate are left out.
 */
export function netWorthSeries(ledger: Ledger, from: MonthKey, to: MonthKey): NetWorthPoint[] {
  return monthRange(from, to).map((month) => {
    const { assets, debts, total } = convertedBalances(ledger, lastDayOf(month));
    return { month, assets, debts, netWorth: total };
  });
}

/** The `count` months ending with `last`. */
export function trailingMonths(last: MonthKey, count: number): { from: MonthKey; to: MonthKey } {
  return { from: addMonths(last, 1 - count), to: last };
}
