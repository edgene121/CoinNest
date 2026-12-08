/**
 * Financial independence: the amount whose yearly withdrawal at a chosen rate
 * covers a year of spending, and when saving at a given pace with a given
 * return gets there. Growth uses the same monthly projection as savings goals
 * (APR / 12 on the balance at the start of each month, rounded half up), so
 * the return should be a real one, after inflation.
 */
import { firstActiveMonth } from './budget';
import { convertedBalances } from './currency/convert';
import { DayKey, MonthKey, addMonths, monthOf } from './date';
import { GoalProjection, projectSavings } from './goalPlan';
import { portfolioOn } from './investments/portfolio';
import { Money, ceilDivide } from './money';
import { Ledger } from './model';
import { cashFlow, summarizeCashFlow } from './reports';

/** The usual starting point: withdraw 4% a year. */
export const DEFAULT_WITHDRAWAL_BPS = 400;
/** A cautious real return: 5% a year. */
export const DEFAULT_RETURN_BPS = 500;

/** What is needed for `withdrawalBps` of it to pay a year's spending; null for a zero rate. */
export function independenceNumber(annualSpending: Money, withdrawalBps: number): Money | null {
  if (withdrawalBps <= 0) return null;
  return ceilDivide(Math.max(0, annualSpending) * 10_000, withdrawalBps);
}

export interface IndependenceInputs {
  /** Net worth of the accounts today plus the priced investments. */
  start: Money;
  accounts: Money;
  investments: Money;
  /** Average monthly spending and saving over the complete months counted. */
  monthlySpending: Money;
  monthlySaving: Money;
  months: number;
}

/** Starting figures from the ledger: the last `months` complete months since the budget began. */
export function independenceInputs(ledger: Ledger, today: DayKey, months = 12): IndependenceInputs {
  const accounts = convertedBalances(ledger, today).total;
  const investments = portfolioOn(ledger, today).value;
  const last = addMonths(monthOf(today), -1);
  const wanted = addMonths(last, 1 - months);
  const begun = firstActiveMonth(ledger, monthOf(today));
  const flow = cashFlow(ledger, begun > wanted ? begun : wanted, last);
  const summary = summarizeCashFlow(flow);
  return {
    start: accounts + investments,
    accounts,
    investments,
    monthlySpending: summary.averageSpending,
    monthlySaving: flow.length === 0 ? 0 : Math.floor(summary.net / flow.length),
    months: flow.length,
  };
}

export interface IndependencePlan {
  target: Money | null;
  projection: GoalProjection | null;
  /** Months sooner than `projection` when saving `step` more each month; null when either never arrives. */
  soonerWithStep: number | null;
}

/** Projects `start` forward from the month after `today`, saving `monthly` with `returnBps` a year. */
export function planIndependence(
  start: Money,
  monthly: Money,
  annualSpending: Money,
  withdrawalBps: number,
  returnBps: number,
  today: DayKey,
  step: Money,
): IndependencePlan {
  const target = independenceNumber(annualSpending, withdrawalBps);
  if (target === null) return { target, projection: null, soonerWithStep: null };
  const first: MonthKey = addMonths(monthOf(today), 1);
  const projection = projectSavings(start, target, Math.max(0, monthly), returnBps, first);
  const faster = step > 0 ? projectSavings(start, target, Math.max(0, monthly) + step, returnBps, first) : null;
  const soonerWithStep = projection.months !== null && faster !== null && faster.months !== null ? projection.months - faster.months : null;
  return { target, projection, soonerWithStep };
}

/** Writes a number of months as "3 years 2 months". */
export function formatDuration(months: number): string {
  const years = Math.floor(months / 12);
  const rest = months % 12;
  const parts = [years > 0 ? `${years} year${years === 1 ? '' : 's'}` : '', rest > 0 || years === 0 ? `${rest} month${rest === 1 ? '' : 's'}` : ''];
  return parts.filter((part) => part !== '').join(' ');
}
