/**
 * Save format. Everything read is validated field by field and checked for
 * consistency (every id a transaction names must exist); a save that does not
 * check out is reported rather than silently repaired or dropped.
 *
 * Changing the format means raising SAVE_VERSION and adding a step to UPGRADES
 * that turns the previous version's JSON into the next one's.
 */
import { isDayKey, isMonthKey } from '../domain/date';
import { findCurrency, isMoney } from '../domain/money';
import {
  ACCOUNT_KINDS,
  Account,
  Category,
  CategoryGroup,
  Frequency,
  Ledger,
  RecurringRule,
  SavingsGoal,
  Settings,
  Transaction,
  TransactionTemplate,
} from '../domain/model';
import { frequencyError } from '../domain/recurring';
import { MAX_NOTE, MAX_TEXT, isIncomeCategory } from '../domain/transactions';

export const SAVE_VERSION = 1;

type Json = Record<string, unknown>;

/** Steps from version n (the key) to version n + 1. Empty until the format first changes. */
const UPGRADES: Record<number, (save: Json) => Json> = {};

export type DecodeResult = { ok: true; data: Ledger; version: number } | { ok: false; error: string };

export function encodeLedger(data: Ledger): string {
  return JSON.stringify({ version: SAVE_VERSION, ...data });
}

export function isRecord(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Dates are compared as text everywhere, so they must stay within four-digit years. */
const isSaneDay = (value: unknown): value is string => isDayKey(value) && value >= '1900-01-01' && value <= '2199-12-31';
const isId = (value: unknown): value is string => typeof value === 'string' && value !== '' && value.length <= 100;
const isText = (value: unknown, max: number): value is string => typeof value === 'string' && value.length <= max;
const isPositive = (value: unknown): value is number => isMoney(value) && value > 0;

function parseAccount(value: unknown): Account | null {
  if (!isRecord(value)) return null;
  const { id, name, kind, openingBalance, openedOn, closed } = value;
  if (
    !isId(id) ||
    !isText(name, MAX_TEXT) ||
    !ACCOUNT_KINDS.some((item) => item.kind === kind) ||
    !isMoney(openingBalance) ||
    !isSaneDay(openedOn) ||
    typeof closed !== 'boolean'
  ) {
    return null;
  }
  return { id, name, kind: kind as Account['kind'], openingBalance, openedOn, closed };
}

function parseGroup(value: unknown): CategoryGroup | null {
  if (!isRecord(value)) return null;
  const { id, name, kind } = value;
  if (!isId(id) || !isText(name, MAX_TEXT) || (kind !== 'income' && kind !== 'expense')) return null;
  return { id, name, kind };
}

function parseCategory(value: unknown): Category | null {
  if (!isRecord(value)) return null;
  const { id, groupId, name, hidden } = value;
  if (!isId(id) || !isId(groupId) || !isText(name, MAX_TEXT) || typeof hidden !== 'boolean') return null;
  return { id, groupId, name, hidden };
}

function parseTemplate(value: Json): TransactionTemplate | null {
  const { kind, amount, accountId, toAccountId, categoryId, payee, note } = value;
  if (
    (kind !== 'income' && kind !== 'expense' && kind !== 'transfer') ||
    !isPositive(amount) ||
    !isId(accountId) ||
    !isText(payee, MAX_TEXT) ||
    !isText(note, MAX_NOTE)
  ) {
    return null;
  }
  if (kind === 'transfer') {
    if (!isId(toAccountId) || categoryId !== undefined) return null;
    return { kind, amount, accountId, toAccountId, payee, note };
  }
  if (!isId(categoryId) || toAccountId !== undefined) return null;
  return { kind, amount, accountId, categoryId, payee, note };
}

function parseTransaction(value: unknown): Transaction | null {
  if (!isRecord(value)) return null;
  const template = parseTemplate(value);
  const { id, date, recurringId } = value;
  if (template === null || !isId(id) || !isSaneDay(date) || (recurringId !== undefined && !isId(recurringId))) return null;
  const transaction: Transaction = { id, date, ...template };
  if (recurringId !== undefined) transaction.recurringId = recurringId;
  return transaction;
}

function parseFrequency(value: unknown): Frequency | null {
  if (!isRecord(value)) return null;
  const { kind, every, day, month } = value;
  let frequency: Frequency;
  if (kind === 'weekly' && typeof every === 'number') frequency = { kind, every };
  else if (kind === 'monthly' && typeof every === 'number' && typeof day === 'number') frequency = { kind, every, day };
  else if (kind === 'yearly' && typeof month === 'number' && typeof day === 'number') frequency = { kind, month, day };
  else return null;
  return frequencyError(frequency) === null ? frequency : null;
}

function parseRule(value: unknown): RecurringRule | null {
  if (!isRecord(value) || !isRecord(value.template)) return null;
  const { id, start, end, lastGenerated } = value;
  const template = parseTemplate(value.template);
  const frequency = parseFrequency(value.frequency);
  if (
    template === null ||
    frequency === null ||
    !isId(id) ||
    !isSaneDay(start) ||
    (end !== undefined && (!isSaneDay(end) || end < start)) ||
    (lastGenerated !== undefined && !isSaneDay(lastGenerated))
  ) {
    return null;
  }
  const rule: RecurringRule = { id, template, frequency, start };
  if (end !== undefined) rule.end = end;
  if (lastGenerated !== undefined) rule.lastGenerated = lastGenerated;
  return rule;
}

function parseGoal(value: unknown): SavingsGoal | null {
  if (!isRecord(value)) return null;
  const { id, name, target, targetMonth, categoryId } = value;
  if (!isId(id) || !isText(name, MAX_TEXT) || !isPositive(target) || !isId(categoryId)) return null;
  if (targetMonth !== undefined && !isMonthKey(targetMonth)) return null;
  const goal: SavingsGoal = { id, name, target, categoryId };
  if (targetMonth !== undefined) goal.targetMonth = targetMonth;
  return goal;
}

function parseAssignments(value: unknown): Ledger['assignments'] | null {
  if (!isRecord(value)) return null;
  const result: Ledger['assignments'] = {};
  for (const [month, row] of Object.entries(value)) {
    if (!isMonthKey(month) || !isRecord(row)) return null;
    const amounts: Record<string, number> = {};
    for (const [categoryId, amount] of Object.entries(row)) {
      if (!isMoney(amount)) return null;
      if (amount !== 0) amounts[categoryId] = amount;
    }
    if (Object.keys(amounts).length > 0) result[month] = amounts;
  }
  return result;
}

function parseSettings(value: unknown): Settings | null {
  if (!isRecord(value)) return null;
  const { currency, overspend } = value;
  if (typeof currency !== 'string' || findCurrency(currency) === undefined) return null;
  if (overspend !== 'carry' && overspend !== 'reset') return null;
  return { currency, overspend };
}

/** Parses each item of a list, naming the first that fails. */
function parseList<T>(value: unknown, parse: (item: unknown) => T | null, what: string): T[] | string {
  if (!Array.isArray(value)) return `The save has no ${what} list.`;
  const items: T[] = [];
  for (const [index, item] of value.entries()) {
    const parsed = parse(item);
    if (parsed === null) return `${what[0].toUpperCase()}${what.slice(1)} #${index + 1} in the save is damaged.`;
    items.push(parsed);
  }
  const ids = items.map((item) => (item as { id: string }).id);
  if (new Set(ids).size !== ids.length) return `The save has duplicate ${what}.`;
  return items;
}

/** Cross-checks the references between parts of a ledger. */
export function consistencyError(ledger: Ledger): string | null {
  const accounts = new Set(ledger.accounts.map((account) => account.id));
  const groups = new Set(ledger.groups.map((group) => group.id));
  const categories = new Set(ledger.categories.map((category) => category.id));
  if (ledger.categories.some((category) => !groups.has(category.groupId))) return 'A category belongs to a missing group.';

  const templateBroken = (template: TransactionTemplate) =>
    !accounts.has(template.accountId) ||
    (template.toAccountId !== undefined && (!accounts.has(template.toAccountId) || template.toAccountId === template.accountId)) ||
    (template.categoryId !== undefined && !categories.has(template.categoryId)) ||
    (template.kind === 'expense' && isIncomeCategory(ledger, template.categoryId!));
  if (ledger.transactions.some(templateBroken)) return 'A transaction refers to something that is missing.';
  if (ledger.recurring.some((rule) => templateBroken(rule.template))) return 'A recurring rule refers to something that is missing.';
  if (ledger.goals.some((goal) => !categories.has(goal.categoryId) || isIncomeCategory(ledger, goal.categoryId))) {
    return 'A goal refers to a missing category.';
  }
  for (const row of Object.values(ledger.assignments)) {
    if (Object.keys(row).some((id) => !categories.has(id) || isIncomeCategory(ledger, id))) {
      return 'An assignment refers to a missing category.';
    }
  }
  return null;
}

export function decodeLedger(raw: string): DecodeResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { ok: false, error: 'The save is not valid JSON.' };
  }
  if (!isRecord(parsed)) return { ok: false, error: 'The save has an unexpected shape.' };
  const { version } = parsed;
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1 || version > SAVE_VERSION) {
    return { ok: false, error: `Unsupported save version: ${String(version)}.` };
  }
  let current = parsed;
  for (let step = version; step < SAVE_VERSION; step++) current = UPGRADES[step](current);

  const accounts = parseList(current.accounts, parseAccount, 'accounts');
  const groups = parseList(current.groups, parseGroup, 'groups');
  const categories = parseList(current.categories, parseCategory, 'categories');
  const transactions = parseList(current.transactions, parseTransaction, 'transactions');
  const recurring = parseList(current.recurring, parseRule, 'recurring rules');
  const goals = parseList(current.goals, parseGoal, 'goals');
  for (const list of [accounts, groups, categories, transactions, recurring, goals]) {
    if (typeof list === 'string') return { ok: false, error: list };
  }
  const assignments = parseAssignments(current.assignments);
  const settings = parseSettings(current.settings);
  if (assignments === null || settings === null) return { ok: false, error: 'The save is missing required fields.' };

  const data = { accounts, groups, categories, transactions, recurring, goals, assignments, settings } as Ledger;
  const error = consistencyError(data);
  return error === null ? { ok: true, version, data } : { ok: false, error };
}
