/**
 * Payees as a list of their own: how often each was paid, how much, when, and
 * from which envelope usually. Payees are matched ignoring case and spaces at
 * the ends, so "Freshmart" and "FreshMart " are one payee; renaming one
 * changes every transaction, recurring rule and categorization rule using it,
 * which also merges payees spelled differently.
 */
import { baseView } from './currency/convert';
import { DayKey, monthOf, monthsBetween } from './date';
import { Money } from './money';
import { Ledger } from './model';
import { categoryParts } from './splits';
import { MAX_TEXT, isIncomeCategory } from './transactions';

export const payeeKey = (payee: string) => payee.trim().toLowerCase();

export interface PayeeSummary {
  key: string;
  /** The spelling used most often; on a tie, the latest one. */
  name: string;
  count: number;
  /** Spending minus refunds, in the budget currency. */
  spent: Money;
  /** Income from this payee, in the budget currency. */
  received: Money;
  first: DayKey;
  last: DayKey;
  /** The category used most often, if any. */
  categoryId?: string;
  /** Spending spread over the months from the first to the last payment, rounded down. */
  monthlyAverage: Money;
  /** How many recurring and categorization rules use the name. */
  rules: number;
}

export function payeeSummaries(original: Ledger): PayeeSummary[] {
  const ledger = baseView(original).ledger;
  const groups = new Map<
    string,
    { spellings: Map<string, { count: number; last: DayKey }>; categories: Map<string, number>; count: number; spent: Money; received: Money; first: DayKey; last: DayKey }
  >();
  for (const transaction of ledger.transactions) {
    if (transaction.kind === 'transfer') continue;
    const key = payeeKey(transaction.payee);
    if (key === '') continue;
    let group = groups.get(key);
    if (group === undefined) {
      group = { spellings: new Map(), categories: new Map(), count: 0, spent: 0, received: 0, first: transaction.date, last: transaction.date };
      groups.set(key, group);
    }
    group.count += 1;
    if (transaction.date < group.first) group.first = transaction.date;
    if (transaction.date > group.last) group.last = transaction.date;
    const spelling = transaction.payee.trim();
    const seen = group.spellings.get(spelling) ?? { count: 0, last: transaction.date };
    group.spellings.set(spelling, { count: seen.count + 1, last: transaction.date > seen.last ? transaction.date : seen.last });
    for (const part of categoryParts(transaction)) {
      group.categories.set(part.categoryId, (group.categories.get(part.categoryId) ?? 0) + 1);
      if (transaction.kind === 'expense') group.spent += part.amount;
      else if (isIncomeCategory(ledger, part.categoryId)) group.received += part.amount;
      else group.spent -= part.amount;
    }
  }
  const ruleCount = (key: string) =>
    original.recurring.filter((rule) => payeeKey(rule.template.payee) === key).length +
    original.rules.filter((rule) => rule.renameTo !== undefined && payeeKey(rule.renameTo) === key).length;
  return [...groups].map(([key, group]) => {
    const name = [...group.spellings].sort((a, b) => b[1].count - a[1].count || (a[1].last < b[1].last ? 1 : a[1].last > b[1].last ? -1 : 0))[0][0];
    const category = [...group.categories].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
    const months = monthsBetween(monthOf(group.first), monthOf(group.last)) + 1;
    const summary: PayeeSummary = {
      key,
      name,
      count: group.count,
      spent: group.spent,
      received: group.received,
      first: group.first,
      last: group.last,
      monthlyAverage: Math.floor(Math.max(0, group.spent) / months),
      rules: ruleCount(key),
    };
    if (category !== undefined) summary.categoryId = category[0];
    return summary;
  });
}

export type PayeeSort = 'spent' | 'count' | 'recent' | 'name';

export function sortPayees(payees: readonly PayeeSummary[], by: PayeeSort): PayeeSummary[] {
  const byName = (a: PayeeSummary, b: PayeeSummary) => a.name.localeCompare(b.name);
  return [...payees].sort((a, b) => {
    switch (by) {
      case 'spent':
        return b.spent - a.spent || byName(a, b);
      case 'count':
        return b.count - a.count || byName(a, b);
      case 'recent':
        return a.last === b.last ? byName(a, b) : a.last < b.last ? 1 : -1;
      case 'name':
        return byName(a, b);
    }
  });
}

export function searchPayees(payees: readonly PayeeSummary[], text: string): PayeeSummary[] {
  const needle = text.trim().toLowerCase();
  return needle === '' ? [...payees] : payees.filter((payee) => payee.key.includes(needle));
}

export function renamePayeeError(to: string): string | null {
  if (to.trim() === '') return 'Enter the new name.';
  if (to.trim().length > MAX_TEXT) return `Keep the name under ${MAX_TEXT} characters.`;
  return null;
}

/** How many transactions, recurring rules and categorization rules a rename would change. */
export function renameImpact(ledger: Ledger, from: string): { transactions: number; recurring: number; rules: number } {
  const key = payeeKey(from);
  return {
    transactions: ledger.transactions.filter((transaction) => payeeKey(transaction.payee) === key).length,
    recurring: ledger.recurring.filter((rule) => payeeKey(rule.template.payee) === key).length,
    rules: ledger.rules.filter((rule) => rule.renameTo !== undefined && payeeKey(rule.renameTo) === key).length,
  };
}

/** Renames a payee everywhere; renaming to another payee's name merges the two. */
export function renamePayee(ledger: Ledger, from: string, to: string): Ledger {
  const error = renamePayeeError(to);
  if (error !== null) throw new Error(error);
  const key = payeeKey(from);
  const name = to.trim();
  if (key === '') return ledger;
  const matches = (payee: string) => payeeKey(payee) === key && payee !== name;
  if (
    !ledger.transactions.some((transaction) => matches(transaction.payee)) &&
    !ledger.recurring.some((rule) => matches(rule.template.payee)) &&
    !ledger.rules.some((rule) => rule.renameTo !== undefined && matches(rule.renameTo))
  ) {
    return ledger;
  }
  return {
    ...ledger,
    transactions: ledger.transactions.map((transaction) => (matches(transaction.payee) ? { ...transaction, payee: name } : transaction)),
    recurring: ledger.recurring.map((rule) => (matches(rule.template.payee) ? { ...rule, template: { ...rule.template, payee: name } } : rule)),
    rules: ledger.rules.map((rule) => (rule.renameTo !== undefined && matches(rule.renameTo) ? { ...rule, renameTo: name } : rule)),
  };
}

/** Sets the category of every transaction from this payee that is not split, for tidying up after an import. */
export function recategorizePayee(ledger: Ledger, payee: string, categoryId: string): Ledger {
  const key = payeeKey(payee);
  const category = ledger.categories.find((item) => item.id === categoryId);
  if (category === undefined) throw new Error('Choose a category.');
  const income = isIncomeCategory(ledger, categoryId);
  let changed = 0;
  const transactions = ledger.transactions.map((transaction) => {
    if (payeeKey(transaction.payee) !== key || transaction.categoryId === undefined || transaction.categoryId === categoryId) return transaction;
    // Spending cannot go to an income category; refunds and income keep their meaning.
    if (transaction.kind === 'expense' && income) return transaction;
    if (transaction.kind === 'income' && income !== isIncomeCategory(ledger, transaction.categoryId)) return transaction;
    changed += 1;
    return { ...transaction, categoryId };
  });
  return changed === 0 ? ledger : { ...ledger, transactions };
}
