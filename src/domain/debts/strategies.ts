/**
 * Paying off several debts with one monthly amount. Every debt gets its
 * minimum; whatever is left goes to one target debt at a time, chosen by the
 * strategy. When a debt is paid off its minimum joins the extra ("rolls over").
 *
 * - Snowball: smallest balance first, for quick wins.
 * - Avalanche: highest interest rate first, which costs the least interest.
 */
import { MonthKey, addMonths } from '../date';
import { Money } from '../money';
import { Bps, amortize, monthlyInterest } from './amortization';

export type Strategy = 'snowball' | 'avalanche' | 'custom';

export interface PlanDebt {
  id: string;
  balance: Money;
  aprBps: Bps;
  minimum: Money;
}

export interface DebtOutcome {
  id: string;
  /** The month of the last payment, or null if it is not paid within the limit. */
  paidOffIn: MonthKey | null;
  months: number;
  interest: Money;
}

export interface PlanMonth {
  month: MonthKey;
  /** Payment to each debt this month, by id. */
  payments: Record<string, Money>;
  /** Balances after this month's payments. */
  balances: Record<string, Money>;
  interest: Money;
}

export type PayoffPlan =
  | {
      ok: true;
      strategy: Strategy;
      order: string[];
      months: PlanMonth[];
      outcomes: DebtOutcome[];
      totalInterest: Money;
      totalPaid: Money;
      debtFreeIn: MonthKey;
    }
  | { ok: false; error: string };

/** The order in which a strategy targets debts. Ties keep the input order. */
export function targetOrder(debts: readonly PlanDebt[], strategy: Strategy): string[] {
  const indexed = debts.map((debt, index) => ({ debt, index }));
  if (strategy === 'snowball') indexed.sort((a, b) => a.debt.balance - b.debt.balance || a.index - b.index);
  if (strategy === 'avalanche') indexed.sort((a, b) => b.debt.aprBps - a.debt.aprBps || a.debt.balance - b.debt.balance || a.index - b.index);
  return indexed.map(({ debt }) => debt.id);
}

export function minimumTotal(debts: readonly PlanDebt[]): Money {
  return debts.reduce((total, debt) => total + (debt.balance > 0 ? debt.minimum : 0), 0);
}

/**
 * Simulates paying `budget` every month, starting in `firstMonth`. Fails when the
 * budget does not cover the minimums, or when the debts would never be repaid.
 */
export function planPayoff(
  debts: readonly PlanDebt[],
  budget: Money,
  firstMonth: MonthKey,
  strategy: Strategy,
  customOrder?: readonly string[],
  limit = 600,
): PayoffPlan {
  const active = debts.filter((debt) => debt.balance > 0);
  if (active.length === 0) return { ok: false, error: 'There are no balances to pay off.' };
  if (budget < minimumTotal(active)) {
    return { ok: false, error: 'The monthly amount does not cover the minimum payments.' };
  }
  const order =
    strategy === 'custom'
      ? [...(customOrder ?? []).filter((id) => active.some((debt) => debt.id === id)), ...active.map((d) => d.id).filter((id) => !customOrder?.includes(id))]
      : targetOrder(active, strategy);

  const balance = new Map(active.map((debt) => [debt.id, debt.balance]));
  const outcomes = new Map<string, DebtOutcome>(active.map((debt) => [debt.id, { id: debt.id, paidOffIn: null, months: 0, interest: 0 }]));
  const months: PlanMonth[] = [];
  let totalInterest = 0;
  let totalPaid = 0;

  for (let index = 0; [...balance.values()].some((value) => value > 0); index++) {
    if (index >= limit) return { ok: false, error: `The debts would take more than ${limit / 12} years to repay.` };
    const month = addMonths(firstMonth, index);
    const payments: Record<string, Money> = {};
    let interestThisMonth = 0;

    // Interest first, so this month's payments are measured against what is owed.
    for (const debt of active) {
      const owed = balance.get(debt.id)!;
      if (owed <= 0) continue;
      const interest = monthlyInterest(owed, debt.aprBps);
      balance.set(debt.id, owed + interest);
      outcomes.get(debt.id)!.interest += interest;
      interestThisMonth += interest;
    }
    let left = budget;
    for (const debt of active) {
      const owed = balance.get(debt.id)!;
      if (owed <= 0) continue;
      const pay = Math.min(debt.minimum, owed, left);
      payments[debt.id] = pay;
      balance.set(debt.id, owed - pay);
      left -= pay;
    }
    // Everything else goes down the order: the first unpaid target, then the next.
    for (const id of order) {
      if (left <= 0) break;
      const owed = balance.get(id)!;
      if (owed <= 0) continue;
      const pay = Math.min(owed, left);
      payments[id] = (payments[id] ?? 0) + pay;
      balance.set(id, owed - pay);
      left -= pay;
    }
    const paid = Object.values(payments).reduce((total, amount) => total + amount, 0);
    if (paid <= interestThisMonth && [...balance.values()].some((value) => value > 0)) {
      return { ok: false, error: 'The payments do not cover the interest, so the debts would never go down.' };
    }
    totalInterest += interestThisMonth;
    totalPaid += paid;
    for (const debt of active) {
      const outcome = outcomes.get(debt.id)!;
      if (outcome.paidOffIn !== null || payments[debt.id] === undefined) continue;
      outcome.months = index + 1;
      if (balance.get(debt.id)! <= 0) outcome.paidOffIn = month;
    }
    months.push({ month, payments, balances: Object.fromEntries(balance), interest: interestThisMonth });
  }
  return {
    ok: true,
    strategy,
    order,
    months,
    outcomes: active.map((debt) => outcomes.get(debt.id)!),
    totalInterest,
    totalPaid,
    debtFreeIn: months[months.length - 1].month,
  };
}

/** Paying only each debt's own minimum, with nothing rolling over when one is repaid. */
export type MinimumsOnly = { ok: true; totalInterest: Money; debtFreeIn: MonthKey } | { ok: false; error: string };

export function minimumsOnly(debts: readonly PlanDebt[], firstMonth: MonthKey): MinimumsOnly {
  let totalInterest = 0;
  let debtFreeIn = firstMonth;
  for (const debt of debts.filter((item) => item.balance > 0)) {
    const schedule = amortize(debt.balance, debt.aprBps, debt.minimum, firstMonth);
    if (!schedule.ok) return { ok: false, error: schedule.error };
    totalInterest += schedule.totalInterest;
    if (schedule.payoffMonth > debtFreeIn) debtFreeIn = schedule.payoffMonth;
  }
  return { ok: true, totalInterest, debtFreeIn };
}

export interface StrategyComparison {
  snowball: PayoffPlan;
  avalanche: PayoffPlan;
  /** What paying only the minimums would cost, for showing what the extra money buys. */
  minimumsOnly: MinimumsOnly;
  /** Interest the avalanche saves over the snowball (zero or more). */
  avalancheSaves: Money;
}

export function compareStrategies(debts: readonly PlanDebt[], budget: Money, firstMonth: MonthKey): StrategyComparison {
  const snowball = planPayoff(debts, budget, firstMonth, 'snowball');
  const avalanche = planPayoff(debts, budget, firstMonth, 'avalanche');
  return {
    snowball,
    avalanche,
    minimumsOnly: minimumsOnly(debts, firstMonth),
    avalancheSaves: snowball.ok && avalanche.ok ? Math.max(0, snowball.totalInterest - avalanche.totalInterest) : 0,
  };
}
