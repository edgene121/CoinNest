/**
 * The bill calendar: every payment expected on a day, from recurring rules,
 * planned items, transactions entered with a future date and subscriptions
 * found in the history that no rule tracks yet. Past occurrences of a rule
 * count as paid when the rule created their transaction.
 */
import { accountCurrency } from './currency/convert';
import { DayKey, MonthKey, addDays, dayParts, daysInMonth, firstDayOf, lastDayOf, monthParts } from './date';
import { detectSubscriptions, frequencyFor } from './insights/subscriptions';
import { Money } from './money';
import { Ledger } from './model';
import { generatedId, occurrencesBetween } from './recurring';
import { isIncomeCategory } from './transactions';

export type BillSource = 'recurring' | 'planned' | 'scheduled' | 'subscription';

export interface Bill {
  date: DayKey;
  source: BillSource;
  /** The rule, planned item, transaction or subscription key. */
  sourceId: string;
  label: string;
  kind: 'income' | 'expense' | 'transfer';
  /** Positive, in the account's currency. */
  amount: Money;
  currency: string;
  accountId: string;
  /** True once the money has moved: a past occurrence a rule created, or a transaction dated today or earlier. */
  paid: boolean;
}

const SOURCE_ORDER: Record<BillSource, number> = { scheduled: 0, recurring: 1, planned: 2, subscription: 3 };

/** Every expected payment from `from` through `to`, by date. */
export function billsBetween(ledger: Ledger, from: DayKey, to: DayKey, today: DayKey): Bill[] {
  const bills: Bill[] = [];
  const existing = new Set(ledger.transactions.map((transaction) => transaction.id));
  const currencyOf = (accountId: string) => accountCurrency(ledger, ledger.accounts.find((account) => account.id === accountId));
  const categoryName = (id: string | undefined) => ledger.categories.find((category) => category.id === id)?.name ?? '';
  const accountName = (id: string | undefined) => ledger.accounts.find((account) => account.id === id)?.name ?? '';

  for (const rule of ledger.recurring) {
    const { template } = rule;
    const label =
      template.payee !== '' ? template.payee : template.kind === 'transfer' ? `To ${accountName(template.toAccountId)}` : categoryName(template.categoryId) || 'Split';
    for (const date of occurrencesBetween(rule, from, to, 400)) {
      bills.push({
        date,
        source: 'recurring',
        sourceId: rule.id,
        label,
        kind: template.kind,
        amount: template.amount,
        currency: currencyOf(template.accountId),
        accountId: template.accountId,
        paid: existing.has(generatedId(rule.id, date)),
      });
    }
  }

  for (const item of ledger.planned) {
    if (item.date < from || item.date > to) continue;
    bills.push({
      date: item.date,
      source: 'planned',
      sourceId: item.id,
      label: item.note !== '' ? item.note : categoryName(item.categoryId) || 'Planned',
      kind: item.kind,
      amount: item.amount,
      currency: currencyOf(item.accountId),
      accountId: item.accountId,
      paid: false,
    });
  }

  // Transactions entered ahead of time are bills too; generated ones are already listed under their rule.
  for (const transaction of ledger.transactions) {
    if (transaction.recurringId !== undefined || transaction.date < from || transaction.date > to || transaction.date <= today) continue;
    bills.push({
      date: transaction.date,
      source: 'scheduled',
      sourceId: transaction.id,
      label: transaction.payee !== '' ? transaction.payee : categoryName(transaction.categoryId) || 'Scheduled',
      kind: transaction.kind,
      amount: transaction.amount,
      currency: currencyOf(transaction.accountId),
      accountId: transaction.accountId,
      paid: false,
    });
  }

  for (const subscription of detectSubscriptions(ledger, today)) {
    if (subscription.ruleId !== undefined || !subscription.active) continue;
    const rule = { frequency: frequencyFor(subscription.cadence, subscription.last), start: subscription.next };
    // Only expected payments after today: earlier ones either happened (and are in the history) or did not.
    const start = from > today ? from : addDays(today, 1);
    for (const date of occurrencesBetween(rule, start, to, 60)) {
      bills.push({
        date,
        source: 'subscription',
        sourceId: subscription.key,
        label: subscription.payee,
        kind: 'expense',
        amount: subscription.amount,
        currency: currencyOf(subscription.accountId),
        accountId: subscription.accountId,
        paid: false,
      });
    }
  }

  return bills.sort((a, b) => (a.date === b.date ? SOURCE_ORDER[a.source] - SOURCE_ORDER[b.source] || a.label.localeCompare(b.label) : a.date < b.date ? -1 : 1));
}

/** 0 for Monday through 6 for Sunday. */
export function weekdayIndex(day: DayKey): number {
  const { year, month, day: date } = dayParts(day);
  const sundayFirst = new Date(Date.UTC(year, month - 1, date)).getUTCDay();
  return (sundayFirst + 6) % 7;
}

/** The month as weeks starting on Monday; days outside the month are null. */
export function calendarWeeks(month: MonthKey): (DayKey | null)[][] {
  const { year, month: value } = monthParts(month);
  const cells: (DayKey | null)[] = Array.from({ length: weekdayIndex(firstDayOf(month)) }, () => null);
  for (let day = 1; day <= daysInMonth(year, value); day++) cells.push(`${month}-${String(day).padStart(2, '0')}`);
  while (cells.length % 7 !== 0) cells.push(null);
  return Array.from({ length: cells.length / 7 }, (_, index) => cells.slice(index * 7, index * 7 + 7));
}

export interface CalendarDay {
  date: DayKey;
  bills: Bill[];
  /** Money going out that day in the budget currency's accounts; other currencies are listed but not added. */
  out: Money;
  in: Money;
}

/** The month's bills grouped by day, with each day's totals. */
export function billCalendar(ledger: Ledger, month: MonthKey, today: DayKey): Map<DayKey, CalendarDay> {
  const result = new Map<DayKey, CalendarDay>();
  for (const bill of billsBetween(ledger, firstDayOf(month), lastDayOf(month), today)) {
    let day = result.get(bill.date);
    if (day === undefined) result.set(bill.date, (day = { date: bill.date, bills: [], out: 0, in: 0 }));
    day.bills.push(bill);
    if (bill.currency !== ledger.settings.currency) continue;
    if (bill.kind === 'expense') day.out += bill.amount;
    if (bill.kind === 'income') day.in += bill.amount;
  }
  return result;
}

/** Unpaid bills from today through `days` days ahead. */
export function dueSoon(ledger: Ledger, today: DayKey, days: number): Bill[] {
  return billsBetween(ledger, today, addDays(today, days), today).filter((bill) => !bill.paid && bill.kind !== 'income');
}

export interface PayPeriod {
  /** The payday that starts the period. */
  start: DayKey;
  /** The day before the next payday. */
  end: DayKey;
  income: Money;
  bills: Bill[];
  billTotal: Money;
  /** Income minus the bills due before the next payday. */
  left: Money;
}

/**
 * Splits the coming months at each expected payday (recurring income in an
 * income category) and adds up the bills due before the next one. Only
 * amounts in the budget currency are added up.
 */
export function payPeriods(ledger: Ledger, today: DayKey, count = 4): PayPeriod[] {
  const horizon = addDays(today, 400);
  const bills = billsBetween(ledger, today, horizon, today).filter((bill) => bill.currency === ledger.settings.currency);
  const salaryRules = new Set(
    ledger.recurring
      .filter((rule) => rule.template.kind === 'income' && rule.template.categoryId !== undefined && isIncomeCategory(ledger, rule.template.categoryId))
      .map((rule) => rule.id),
  );
  const paydays = [...new Set(bills.filter((bill) => bill.source === 'recurring' && salaryRules.has(bill.sourceId)).map((bill) => bill.date))].sort();
  const periods: PayPeriod[] = [];
  for (let index = 0; index + 1 < paydays.length && periods.length < count; index++) {
    const start = paydays[index];
    const end = addDays(paydays[index + 1], -1);
    const inPeriod = bills.filter((bill) => bill.date >= start && bill.date <= end);
    const income = inPeriod
      .filter((bill) => bill.kind === 'income' && bill.source === 'recurring' && salaryRules.has(bill.sourceId))
      .reduce((total, bill) => total + bill.amount, 0);
    const due = inPeriod.filter((bill) => bill.kind === 'expense' && !bill.paid);
    const billTotal = due.reduce((total, bill) => total + bill.amount, 0);
    periods.push({ start, end, income, bills: due, billTotal, left: income - billTotal });
  }
  return periods;
}
