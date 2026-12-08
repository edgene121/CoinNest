/**
 * Reports as CSV for a spreadsheet. Amounts are plain decimals with a point
 * ("-1234.50") so any spreadsheet reads them as numbers, and text that a
 * spreadsheet would run as a formula is defused.
 */
import { computeBudget, firstActiveMonth } from '../budget';
import { accountCurrency, baseView } from '../currency/convert';
import { dailySpending } from '../daily';
import { DayKey, MonthKey, addDays, firstDayOf, formatDay, lastDayOf, monthRange } from '../date';
import { writeCsv } from '../import/csv';
import { Money, amountToInput, findCurrency } from '../money';
import { Ledger, Transaction } from '../model';
import { cashFlow, netWorthSeries, spendingByCategory } from '../reports';
import { totalsByTag } from '../tags';
import { MonthComparison } from './compare';
import { Subscription } from './subscriptions';

/** A decimal amount in a currency's own precision, such as "-12.50" or "1500". */
export function csvAmount(amount: Money, code: string): string {
  const currency = findCurrency(code);
  if (currency === undefined) throw new Error(`Unknown currency ${code}`);
  return `${amount < 0 ? '-' : ''}${amountToInput(amount, currency)}`;
}

/**
 * Text starting with =, +, - or @ is run as a formula by spreadsheets, which a
 * crafted payee name could abuse; a leading apostrophe makes it plain text.
 */
export function safeText(text: string): string {
  return /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
}

/** Basis points as a percentage with one decimal, such as "12.5". */
function percent(basisPoints: number | null): string {
  return basisPoints === null ? '' : (basisPoints / 100).toFixed(1);
}

export function transactionsCsv(ledger: Ledger, transactions: readonly Transaction[]): string {
  const account = (id: string | undefined) => ledger.accounts.find((item) => item.id === id)?.name ?? '';
  const category = (id: string | undefined) => ledger.categories.find((item) => item.id === id)?.name ?? '';
  const rows: string[][] = [['Date', 'Kind', 'Account', 'To account', 'Category', 'Payee', 'Note', 'Amount', 'Currency', 'Received', 'Tags', 'Status']];
  for (const transaction of transactions) {
    const currency = accountCurrency(ledger, ledger.accounts.find((item) => item.id === transaction.accountId));
    const sign = transaction.kind === 'expense' ? -1 : 1;
    const common = (categoryName: string, amount: Money, note: string) => [
      transaction.date,
      transaction.kind,
      safeText(account(transaction.accountId)),
      safeText(account(transaction.toAccountId)),
      safeText(categoryName),
      safeText(transaction.payee),
      safeText(note),
      csvAmount(sign * amount, currency),
      currency,
      transaction.toAmount === undefined ? '' : csvAmount(transaction.toAmount, accountCurrency(ledger, ledger.accounts.find((item) => item.id === transaction.toAccountId))),
      (transaction.tags ?? []).join(' '),
      transaction.status ?? '',
    ];
    if (transaction.splits === undefined) {
      rows.push(common(category(transaction.categoryId), transaction.amount, transaction.note));
      continue;
    }
    // One row per part, so the amounts in a spreadsheet add up by category.
    transaction.splits.forEach((part) => rows.push(common(category(part.categoryId), part.amount, part.note !== '' ? part.note : transaction.note)));
  }
  return writeCsv(rows);
}

export function spendingCsv(ledger: Ledger, month: MonthKey): string {
  const code = ledger.settings.currency;
  const name = (id: string) => ledger.categories.find((item) => item.id === id)?.name ?? id;
  return writeCsv([
    ['Category', 'Spent', 'Share %'],
    ...spendingByCategory(ledger, month).map((row) => [safeText(name(row.categoryId)), csvAmount(row.spent, code), percent(row.share)]),
  ]);
}

export function cashFlowCsv(ledger: Ledger, from: MonthKey, to: MonthKey): string {
  const code = ledger.settings.currency;
  return writeCsv([
    ['Month', 'Income', 'Spending', 'Net'],
    ...cashFlow(ledger, from, to).map((row) => [row.month, csvAmount(row.income, code), csvAmount(row.spending, code), csvAmount(row.net, code)]),
  ]);
}

export function netWorthCsv(ledger: Ledger, from: MonthKey, to: MonthKey): string {
  const code = ledger.settings.currency;
  return writeCsv([
    ['Month', 'Assets', 'Debts', 'Net worth'],
    ...netWorthSeries(ledger, from, to).map((row) => [row.month, csvAmount(row.assets, code), csvAmount(row.debts, code), csvAmount(row.netWorth, code)]),
  ]);
}

export function comparisonCsv(ledger: Ledger, comparison: MonthComparison): string {
  const code = ledger.settings.currency;
  const name = (id: string) => ledger.categories.find((item) => item.id === id)?.name ?? id;
  return writeCsv([
    ['Category', comparison.month, comparison.previousMonth, 'Change', 'Three-month average'],
    ['Income', csvAmount(comparison.income.current, code), csvAmount(comparison.income.previous, code), csvAmount(comparison.income.current - comparison.income.previous, code), ''],
    [
      'Spending',
      csvAmount(comparison.spending.current, code),
      csvAmount(comparison.spending.previous, code),
      csvAmount(comparison.spending.current - comparison.spending.previous, code),
      '',
    ],
    ...comparison.categories.map((row) => [
      safeText(name(row.categoryId)),
      csvAmount(row.current, code),
      csvAmount(row.previous, code),
      csvAmount(row.change, code),
      csvAmount(row.average, code),
    ]),
  ]);
}

export function subscriptionsCsv(ledger: Ledger, subscriptions: readonly Subscription[]): string {
  const base = ledger.settings.currency;
  return writeCsv([
    ['Payee', 'Every', 'Amount', 'Currency', 'Last paid', 'Next', 'Yearly', 'Active', 'Tracked by a rule'],
    ...subscriptions.map((item) => {
      const currency = accountCurrency(ledger, ledger.accounts.find((account) => account.id === item.accountId));
      return [
        safeText(item.payee),
        item.cadence,
        csvAmount(item.amount, currency),
        currency,
        item.last,
        item.next,
        item.yearly === null ? '' : csvAmount(item.yearly, base),
        item.active ? 'yes' : 'no',
        item.ruleId === undefined ? 'no' : 'yes',
      ];
    }),
  ]);
}

/** Every day of the month, including days without spending, so a spreadsheet can chart it. */
export function dailyCsv(ledger: Ledger, month: MonthKey): string {
  const code = ledger.settings.currency;
  const days = dailySpending(ledger, month);
  const rows: string[][] = [['Date', 'Weekday', 'Spent', 'Transactions']];
  for (let day = firstDayOf(month); day <= lastDayOf(month); day = addDays(day, 1)) {
    const entry = days.get(day);
    rows.push([day, formatDay(day).slice(0, 3), csvAmount(entry?.spent ?? 0, code), String(entry?.transactions.length ?? 0)]);
  }
  return writeCsv(rows);
}

/** Each envelope's assigned, spent and available amounts per month, one row per envelope and month since the budget began. */
export function envelopesCsv(ledger: Ledger, from: MonthKey, to: MonthKey): string {
  const code = ledger.settings.currency;
  const name = (id: string) => ledger.categories.find((item) => item.id === id)?.name ?? id;
  const begun = firstActiveMonth(ledger, to);
  const rows: string[][] = [['Month', 'Envelope', 'Assigned', 'Spent', 'Available']];
  for (const month of monthRange(begun > from ? begun : from, to)) {
    for (const envelope of computeBudget(ledger, month).envelopes) {
      if (envelope.assigned === 0 && envelope.activity === 0 && envelope.available === 0) continue;
      rows.push([month, safeText(name(envelope.categoryId)), csvAmount(envelope.assigned, code), csvAmount(0 - envelope.activity, code), csvAmount(envelope.available, code)]);
    }
  }
  return writeCsv(rows);
}

export function tagsCsv(ledger: Ledger, from: DayKey, to: DayKey): string {
  const code = ledger.settings.currency;
  return writeCsv([
    ['Tag', 'Spent', 'Income', 'Transactions'],
    ...totalsByTag(baseView(ledger).ledger, from, to).map((row) => [row.tag, csvAmount(row.spent, code), csvAmount(row.income, code), String(row.count)]),
  ]);
}

