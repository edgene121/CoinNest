/**
 * Loan arithmetic in whole minor units. Interest accrues monthly at APR / 12 on
 * the balance at the start of the month and is rounded half up to a whole minor
 * unit. Products are computed with BigInt, since a large balance times a rate in
 * basis points can exceed the range where JavaScript numbers are exact.
 */
import { MonthKey, addMonths } from '../date';
import { Money } from '../money';

/** Annual rates are stored in basis points: 549 means 5.49%. */
export type Bps = number;

export const MAX_APR_BPS: Bps = 100_000;

/** One month's interest on `balance` at `aprBps`, rounded half up. */
export function monthlyInterest(balance: Money, aprBps: Bps): Money {
  if (balance <= 0 || aprBps <= 0) return 0;
  const scaled = BigInt(balance) * BigInt(aprBps);
  // balance × apr / 10,000 / 12, rounded half up.
  const divisor = 120_000n;
  return Number((scaled * 2n + divisor) / (divisor * 2n));
}

/**
 * The level monthly payment that repays `principal` over `months` months,
 * rounded up to a whole minor unit so the loan is never left short. The last
 * payment of a schedule is smaller to absorb the rounding.
 */
export function levelPayment(principal: Money, aprBps: Bps, months: number): Money {
  if (principal <= 0) return 0;
  if (!Number.isInteger(months) || months < 1) throw new Error('A loan needs at least one month.');
  if (aprBps <= 0) return Math.ceil(principal / months);
  const rate = aprBps / 10_000 / 12;
  const payment = (principal * rate) / (1 - Math.pow(1 + rate, -months));
  // Floating point lands within a fraction of a unit; check and nudge with exact interest.
  let candidate = Math.ceil(payment - 1e-6);
  while (candidate > 1 && payoffMonths(principal, aprBps, candidate - 1) <= months) candidate--;
  while (payoffMonths(principal, aprBps, candidate) > months) candidate++;
  return candidate;
}

/** Months until paid off at a fixed payment, or Infinity if the payment never gets ahead of interest. */
export function payoffMonths(principal: Money, aprBps: Bps, payment: Money, limit = 1200): number {
  let balance = principal;
  for (let month = 1; month <= limit; month++) {
    const interest = monthlyInterest(balance, aprBps);
    if (payment <= interest) return Infinity;
    balance = balance + interest - payment;
    if (balance <= 0) return month;
  }
  return Infinity;
}

export interface ScheduleRow {
  /** 1 for the first payment. */
  number: number;
  month: MonthKey;
  payment: Money;
  interest: Money;
  principal: Money;
  /** Extra paid on top of the regular payment this month. */
  extra: Money;
  balance: Money;
}

export interface ScheduleOptions {
  /** Paid on top of the regular payment every month. */
  extraMonthly?: Money;
  /** One-off extra payments by month. */
  lumpSums?: Readonly<Record<MonthKey, Money>>;
  /** Safety stop; schedules longer than this are reported as never ending. */
  limit?: number;
}

export type Schedule =
  | { ok: true; rows: ScheduleRow[]; totalInterest: Money; totalPaid: Money; payoffMonth: MonthKey }
  | { ok: false; error: string };

/** The month-by-month repayment of a balance, starting with a payment in `firstMonth`. */
export function amortize(
  principal: Money,
  aprBps: Bps,
  payment: Money,
  firstMonth: MonthKey,
  options: ScheduleOptions = {},
): Schedule {
  if (principal <= 0) return { ok: false, error: 'There is nothing left to repay.' };
  const limit = options.limit ?? 1200;
  const rows: ScheduleRow[] = [];
  let balance = principal;
  let totalInterest = 0;
  let totalPaid = 0;
  for (let number = 1; balance > 0; number++) {
    if (number > limit) return { ok: false, error: `The loan would take more than ${limit / 12} years to repay.` };
    const month = addMonths(firstMonth, number - 1);
    const interest = monthlyInterest(balance, aprBps);
    const wantedExtra = (options.extraMonthly ?? 0) + (options.lumpSums?.[month] ?? 0);
    if (payment + wantedExtra <= interest) {
      return { ok: false, error: 'The payment does not cover the interest, so the balance would never go down.' };
    }
    const owed = balance + interest;
    const regular = Math.min(payment, owed);
    const extra = Math.min(wantedExtra, owed - regular);
    balance = owed - regular - extra;
    totalInterest += interest;
    totalPaid += regular + extra;
    rows.push({ number, month, payment: regular, interest, principal: regular + extra - interest, extra, balance });
  }
  return { ok: true, rows, totalInterest, totalPaid, payoffMonth: rows[rows.length - 1].month };
}

export interface ExtraPaymentEffect {
  monthsSaved: number;
  interestSaved: Money;
  payoffMonth: MonthKey;
}

/** How much sooner, and how much cheaper, a loan is repaid with extra payments. */
export function extraPaymentEffect(
  principal: Money,
  aprBps: Bps,
  payment: Money,
  firstMonth: MonthKey,
  extra: ScheduleOptions,
): ExtraPaymentEffect | null {
  const base = amortize(principal, aprBps, payment, firstMonth);
  const faster = amortize(principal, aprBps, payment, firstMonth, extra);
  if (!base.ok || !faster.ok) return null;
  return {
    monthsSaved: base.rows.length - faster.rows.length,
    interestSaved: base.totalInterest - faster.totalInterest,
    payoffMonth: faster.payoffMonth,
  };
}

/** "5.49%" from basis points. */
export function formatRate(aprBps: Bps): string {
  const text = (aprBps / 100).toFixed(2).replace(/\.?0+$/, '');
  return `${text}%`;
}

/** Reads "5.49", "5.49%" or "12" as basis points; null if it is not a sensible rate. */
export function parseRate(text: string): Bps | null {
  const match = /^\s*(\d{1,4})(?:[.,](\d{1,2}))?\s*%?\s*$/.exec(text);
  if (!match) return null;
  const bps = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0') || '0');
  return bps <= MAX_APR_BPS ? bps : null;
}
