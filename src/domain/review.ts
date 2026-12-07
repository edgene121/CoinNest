/**
 * The year in review: income, spending and savings for one calendar year,
 * compared with the year before, plus where the money went (envelopes,
 * payees, the largest purchases), on which weekdays, and how many days had
 * no spending at all. Amounts are in the budget currency, converted at each
 * transaction's date; refunds reduce spending.
 */
import { baseView } from './currency/convert';
import { DayKey, addDays, daysBetween, makeMonth, monthOf, monthRange } from './date';
import { weekdayIndex } from './bills';
import { Money, allocate } from './money';
import { Ledger, Transaction } from './model';
import { CashFlowMonth, cashFlow, netWorthSeries, summarizeCashFlow } from './reports';
import { categoryParts } from './splits';
import { isIncomeCategory } from './transactions';

export interface CategoryChange {
  categoryId: string;
  spent: Money;
  /** What the same envelope took the year before. */
  before: Money;
  /** Basis points of the year's spending; the shares add up to 10,000. */
  share: number;
}

export interface PayeeTotal {
  payee: string;
  spent: Money;
  count: number;
}

export interface YearReview {
  year: number;
  /** The last day counted: December 31, or today for the running year. */
  through: DayKey;
  months: CashFlowMonth[];
  income: Money;
  spending: Money;
  saved: Money;
  savingsRate: number | null;
  previous: { income: Money; spending: Money; saved: Money };
  categories: CategoryChange[];
  payees: PayeeTotal[];
  largest: Transaction[];
  /** Spending by weekday, Monday first. */
  weekdays: Money[];
  /** Days from January 1 through `through` with no spending. */
  noSpendDays: number;
  days: number;
  /** Net worth at the end of the year before and at `through`. */
  netWorthStart: Money;
  netWorthEnd: Money;
}

/** Net spending of each part of a transaction: positive for spending, negative for refunds, zero for income and transfers. */
function spendingParts(ledger: Ledger, transaction: Transaction): { categoryId: string; amount: Money }[] {
  if (transaction.kind === 'transfer') return [];
  return categoryParts(transaction).flatMap((part) => {
    if (transaction.kind === 'expense') return [{ categoryId: part.categoryId, amount: part.amount }];
    return isIncomeCategory(ledger, part.categoryId) ? [] : [{ categoryId: part.categoryId, amount: -part.amount }];
  });
}

/** Income and spending per month, counting only days from `from` through `to`. */
function flowBetween(ledger: Ledger, from: DayKey, to: DayKey): CashFlowMonth[] {
  const rows = new Map(monthRange(monthOf(from), monthOf(to)).map((month) => [month, { month, income: 0, spending: 0, net: 0 }]));
  for (const transaction of ledger.transactions) {
    if (transaction.date < from || transaction.date > to || transaction.kind === 'transfer') continue;
    const row = rows.get(monthOf(transaction.date))!;
    for (const part of categoryParts(transaction)) {
      if (transaction.kind === 'expense') row.spending += part.amount;
      else if (isIncomeCategory(ledger, part.categoryId)) row.income += part.amount;
      else row.spending -= part.amount;
    }
  }
  return [...rows.values()].map((row) => ({ ...row, net: row.income - row.spending }));
}

function spendingByCategoryIn(ledger: Ledger, from: DayKey, to: DayKey): Map<string, Money> {
  const totals = new Map<string, Money>();
  for (const transaction of ledger.transactions) {
    if (transaction.date < from || transaction.date > to) continue;
    for (const part of spendingParts(ledger, transaction)) totals.set(part.categoryId, (totals.get(part.categoryId) ?? 0) + part.amount);
  }
  return totals;
}

export function yearReview(original: Ledger, year: number, today: DayKey, limit = 5): YearReview {
  const ledger = baseView(original).ledger;
  const first = `${String(year).padStart(4, '0')}-01-01`;
  const last = `${String(year).padStart(4, '0')}-12-31`;
  const through = today < last ? (today < first ? first : today) : last;
  const months = flowBetween(ledger, first, through);
  const summary = summarizeCashFlow(months);
  const before = summarizeCashFlow(cashFlow(original, makeMonth(year - 1, 1), makeMonth(year - 1, 12)));

  const current = spendingByCategoryIn(ledger, first, through);
  const previousYear = spendingByCategoryIn(ledger, `${year - 1}-01-01`, `${year - 1}-12-31`);
  const rows = [...current].filter(([, spent]) => spent > 0).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const shares = allocate(10_000, rows.map(([, spent]) => spent));
  const categories = rows.map(([categoryId, spent], index) => ({ categoryId, spent, before: Math.max(0, previousYear.get(categoryId) ?? 0), share: shares[index] }));

  const payees = new Map<string, PayeeTotal>();
  const weekdays = [0, 0, 0, 0, 0, 0, 0];
  const spendDays = new Set<DayKey>();
  const expenses: Transaction[] = [];
  for (const transaction of ledger.transactions) {
    if (transaction.date < first || transaction.date > through) continue;
    const net = spendingParts(ledger, transaction).reduce((total, part) => total + part.amount, 0);
    if (net === 0) continue;
    weekdays[weekdayIndex(transaction.date)] += net;
    if (transaction.kind !== 'expense') continue;
    spendDays.add(transaction.date);
    expenses.push(transaction);
    const name = transaction.payee.trim();
    if (name === '') continue;
    const key = name.toLowerCase();
    const row = payees.get(key) ?? { payee: name, spent: 0, count: 0 };
    row.spent += transaction.amount;
    row.count += 1;
    payees.set(key, row);
  }
  const largest = expenses.sort((a, b) => b.amount - a.amount || (a.date < b.date ? -1 : a.date > b.date ? 1 : 0)).slice(0, limit);
  const days = daysBetween(first, through) + 1;
  const worth = netWorthSeries(original, makeMonth(year - 1, 12), makeMonth(year - 1, 12))[0];
  const worthEnd = netWorthSeries(original, monthOf(through), monthOf(through))[0];

  return {
    year,
    through,
    months,
    income: summary.income,
    spending: summary.spending,
    saved: summary.net,
    savingsRate: summary.savingsRate,
    previous: { income: before.income, spending: before.spending, saved: before.net },
    categories,
    payees: [...payees.values()].sort((a, b) => b.spent - a.spent || a.payee.localeCompare(b.payee)).slice(0, limit),
    largest,
    weekdays,
    noSpendDays: days - spendDays.size,
    days,
    netWorthStart: worth.netWorth,
    // Month-end balances: for the running year this counts transactions already entered for later this month.
    netWorthEnd: worthEnd.netWorth,
  };
}

/** Basis points of change from `before` to `after`; null when there was nothing before. */
export function changeBps(before: Money, after: Money): number | null {
  return before > 0 ? Math.round(((after - before) * 10_000) / before) : null;
}

/** The longest run of consecutive days without spending, ending on or before `through`. */
export function longestNoSpendStreak(original: Ledger, from: DayKey, through: DayKey): { days: number; start: DayKey | null } {
  const ledger = baseView(original).ledger;
  const spent = new Set(ledger.transactions.filter((transaction) => transaction.kind === 'expense').map((transaction) => transaction.date));
  let best = { days: 0, start: null as DayKey | null };
  let run = 0;
  let runStart: DayKey | null = null;
  for (let day = from; day <= through; day = addDays(day, 1)) {
    if (spent.has(day)) {
      run = 0;
      runStart = null;
      continue;
    }
    if (run === 0) runStart = day;
    run += 1;
    if (run > best.days) best = { days: run, start: runStart };
  }
  return best;
}
