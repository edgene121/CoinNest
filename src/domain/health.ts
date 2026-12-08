/**
 * A few measures of how sturdy the finances are:
 *
 * - Age of money: how many days passed between money arriving and being spent.
 *   Money in (income, refunds and positive opening balances) forms a queue;
 *   each payment is taken from the oldest money first. A payment's age is the
 *   amount-weighted number of days its money waited, and the age of money is
 *   the amount-weighted average over the most recent payments. Spending money
 *   that has not arrived yet (on credit) counts as zero days.
 * - Runway: how many months the cash, bank and savings accounts would last at
 *   the average spending of the last complete months since the budget began.
 * - Debt against assets, and the savings rate month by month.
 *
 * Amounts are in the budget currency; transfers move money without spending it.
 */
import { firstActiveMonth } from './budget';
import { baseView, convertedBalances } from './currency/convert';
import { DayKey, MonthKey, addMonths, daysBetween, lastDayOf, monthOf } from './date';
import { Money } from './money';
import { AccountKind, Ledger } from './model';
import { cashFlow, summarizeCashFlow } from './reports';

/** How many recent payments the age of money averages over. */
export const AGE_SAMPLE = 10;

export interface PaymentAge {
  date: DayKey;
  amount: Money;
  /** Amount-weighted days its money waited, rounded half up. */
  days: number;
  /** The part of the payment made before money for it had arrived. */
  uncovered: Money;
}

/** Every payment through `today`, oldest first, with how old the money spent was. */
export function paymentAges(original: Ledger, today: DayKey): PaymentAge[] {
  const ledger = baseView(original).ledger;
  type Event = { date: DayKey; amount: Money; inflow: boolean; order: number };
  const events: Event[] = [];
  ledger.accounts.forEach((account, index) => {
    if (account.openingBalance > 0 && account.openedOn <= today) events.push({ date: account.openedOn, amount: account.openingBalance, inflow: true, order: index });
  });
  ledger.transactions.forEach((transaction, index) => {
    if (transaction.date > today || transaction.kind === 'transfer') return;
    events.push({ date: transaction.date, amount: transaction.amount, inflow: transaction.kind === 'income', order: index });
  });
  // Money arriving on a day can be spent the same day.
  events.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : Number(b.inflow) - Number(a.inflow) || a.order - b.order));

  const queue: { date: DayKey; left: Money }[] = [];
  let head = 0;
  const ages: PaymentAge[] = [];
  for (const event of events) {
    if (event.inflow) {
      queue.push({ date: event.date, left: event.amount });
      continue;
    }
    let owed = event.amount;
    let weighted = 0;
    while (owed > 0 && head < queue.length) {
      const bucket = queue[head];
      const taken = Math.min(owed, bucket.left);
      weighted += taken * daysBetween(bucket.date, event.date);
      bucket.left -= taken;
      owed -= taken;
      if (bucket.left === 0) head++;
    }
    ages.push({ date: event.date, amount: event.amount, days: event.amount === 0 ? 0 : Math.round(weighted / event.amount), uncovered: owed });
  }
  return ages;
}

/** Amount-weighted average age of the last `sample` payments, rounded half up; null without payments. */
export function averageAge(ages: readonly PaymentAge[], sample = AGE_SAMPLE): number | null {
  const recent = ages.slice(-sample);
  const total = recent.reduce((sum, age) => sum + age.amount, 0);
  if (total === 0) return null;
  return Math.round(recent.reduce((sum, age) => sum + age.amount * age.days, 0) / total);
}

export interface AgeOfMoney {
  days: number | null;
  /** The age at the end of each of the last months, oldest first; the running month is counted through today. */
  history: { month: MonthKey; days: number | null }[];
  /** Payments among the sample that were partly made before the money arrived. */
  onCredit: number;
}

export function ageOfMoney(ledger: Ledger, today: DayKey, months = 6): AgeOfMoney {
  const ages = paymentAges(ledger, today);
  const current = monthOf(today);
  const history = Array.from({ length: months }, (_, index) => {
    const month = addMonths(current, index + 1 - months);
    const end = lastDayOf(month);
    return { month, days: averageAge(ages.filter((age) => age.date <= end)) };
  });
  return { days: averageAge(ages), history, onCredit: ages.slice(-AGE_SAMPLE).filter((age) => age.uncovered > 0).length };
}

/** Accounts whose money can be reached quickly. */
const LIQUID: readonly AccountKind[] = ['cash', 'bank', 'savings'];

export interface Runway {
  /** Cash, bank and savings balances today. */
  liquid: Money;
  /** Average monthly spending over the complete months counted. */
  monthlySpending: Money;
  /** Complete months counted: fewer than asked for when the budget is younger. */
  months: number;
  /** Months the liquid money would last, in tenths, rounded down; null without spending. */
  tenths: number | null;
}

/** How long the liquid accounts would last at the average spending of the last `months` complete months. */
export function runway(ledger: Ledger, today: DayKey, months = 3): Runway {
  const balances = convertedBalances(ledger, today);
  let liquid = 0;
  for (const account of ledger.accounts) {
    if (!LIQUID.includes(account.kind)) continue;
    liquid += balances.accounts.get(account.id)?.converted ?? 0;
  }
  const last = addMonths(monthOf(today), -1);
  const wanted = addMonths(last, 1 - months);
  const start = firstActiveMonth(ledger, monthOf(today));
  const flow = cashFlow(ledger, start > wanted ? start : wanted, last);
  const spending = summarizeCashFlow(flow).averageSpending;
  return {
    liquid,
    monthlySpending: spending,
    months: flow.length,
    tenths: spending > 0 ? Math.max(0, Math.floor((liquid * 10) / spending)) : null,
  };
}

/** Writes tenths of a month as "4.5". */
export function formatTenths(tenths: number): string {
  return `${Math.floor(tenths / 10)}.${tenths % 10}`;
}

export interface DebtRatio {
  assets: Money;
  debts: Money;
  /** Debts as a share of assets in basis points; null without assets. */
  ratio: number | null;
}

export function debtRatio(ledger: Ledger, today: DayKey): DebtRatio {
  const { assets, debts } = convertedBalances(ledger, today);
  return { assets, debts, ratio: assets > 0 ? Math.round((debts * 10_000) / assets) : null };
}

/** The savings rate of each of the `count` complete months before today, oldest first, in basis points. */
export function savingsRates(ledger: Ledger, today: DayKey, count = 6): { month: MonthKey; rate: number | null; net: Money }[] {
  const last = addMonths(monthOf(today), -1);
  return cashFlow(ledger, addMonths(last, 1 - count), last).map((row) => ({
    month: row.month,
    net: row.net,
    rate: row.income > 0 ? Math.round((row.net * 10_000) / row.income) : null,
  }));
}
