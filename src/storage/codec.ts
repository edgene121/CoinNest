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
  CategoryRule,
  Attachment,
  Debt,
  ExchangeRate,
  CategoryGroup,
  ForecastSettings,
  Frequency,
  ImportProfile,
  ImportRecord,
  Ledger,
  PlannedItem,
  Reconciliation,
  RecurringRule,
  Split,
  SavingsGoal,
  EnvelopeTarget,
  Person,
  Share,
  SharedEntry,
  Holding,
  Trade,
  Quote,
  Settings,
  Transaction,
  TransactionTemplate,
} from '../domain/model';
import { rateError } from '../domain/currency/rates';
import { MAX_APR_BPS } from '../domain/debts/amortization';
import { DATE_FORMATS } from '../domain/import/formats';
import { AmountColumns, ColumnMapping } from '../domain/import/mapping';
import { attachmentsError } from '../domain/attachments';
import { frequencyError } from '../domain/recurring';
import { ASSET_CLASSES, MAX_QUANTITY } from '../domain/investments/holdings';
import { replayLots } from '../domain/investments/lots';
import { MAX_PARTICIPANTS, ME, participants } from '../domain/shared';
import { MAX_EVERY_MONTHS } from '../domain/targets';
import { MAX_SPLITS, categoryParts } from '../domain/splits';
import { tagsError } from '../domain/tags';
import { MAX_NOTE, MAX_TEXT, isIncomeCategory } from '../domain/transactions';

export const SAVE_VERSION = 3;

type Json = Record<string, unknown>;

/** Steps from version n (the key) to version n + 1. */
const UPGRADES: Record<number, (save: Json) => Json> = {
  // Stage 2 added rules, debts, exchange rates, reconciliation, the forecast and statement imports.
  1: (save) => ({
    ...save,
    version: 2,
    rules: [],
    debts: [],
    rates: [],
    reconciliations: [],
    planned: [],
    forecast: { thresholds: {}, budgetSpending: true },
    importProfiles: [],
    imports: [],
  }),
  // Stage 3 added envelope targets, shared costs and investments.
  2: (save) => ({
    ...save,
    version: 3,
    targets: [],
    people: [],
    shared: [],
    holdings: [],
    trades: [],
    quotes: [],
  }),
};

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
  const { id, name, kind, openingBalance, openedOn, closed, currency } = value;
  if (
    !isId(id) ||
    !isText(name, MAX_TEXT) ||
    !ACCOUNT_KINDS.some((item) => item.kind === kind) ||
    !isMoney(openingBalance) ||
    !isSaneDay(openedOn) ||
    typeof closed !== 'boolean' ||
    (currency !== undefined && (typeof currency !== 'string' || findCurrency(currency) === undefined))
  ) {
    return null;
  }
  const account: Account = { id, name, kind: kind as Account['kind'], openingBalance, openedOn, closed };
  if (currency !== undefined) account.currency = currency;
  return account;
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
  const { kind, amount, accountId, toAccountId, toAmount, categoryId, payee, note } = value;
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
    const tags = parseTags(value.tags);
    if (tags === null || value.splits !== undefined) return null;
    if (toAmount === undefined) return withTags({ kind, amount, accountId, toAccountId, payee, note }, tags);
    return isPositive(toAmount) ? withTags({ kind, amount, accountId, toAccountId, toAmount, payee, note }, tags) : null;
  }
  if (toAccountId !== undefined || toAmount !== undefined) return null;
  const tags = parseTags(value.tags);
  if (tags === null) return null;
  if (value.splits !== undefined) {
    const splits = parseSplits(value.splits);
    if (splits === null || categoryId !== undefined || splits.reduce((total, split) => total + split.amount, 0) !== amount) return null;
    return withTags({ kind, amount, accountId, splits, payee, note }, tags);
  }
  if (!isId(categoryId)) return null;
  return withTags({ kind, amount, accountId, categoryId, payee, note }, tags);
}

function withTags(template: TransactionTemplate, tags: string[] | undefined): TransactionTemplate {
  return tags === undefined ? template : { ...template, tags };
}

function parseTags(value: unknown): string[] | undefined | null {
  if (value === undefined) return undefined;
  return Array.isArray(value) && value.length > 0 && tagsError(value as string[]) === null ? (value as string[]) : null;
}

function parseSplits(value: unknown): Split[] | null {
  if (!Array.isArray(value) || value.length < 2 || value.length > MAX_SPLITS) return null;
  const splits: Split[] = [];
  for (const item of value) {
    if (!isRecord(item) || !isId(item.categoryId) || !isPositive(item.amount) || !isText(item.note, MAX_NOTE)) return null;
    splits.push({ categoryId: item.categoryId, amount: item.amount, note: item.note });
  }
  return splits;
}

function parseAttachments(value: unknown): Attachment[] | undefined | null {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length === 0) return null;
  const attachments: Attachment[] = [];
  for (const item of value) {
    if (!isRecord(item) || !isId(item.id) || typeof item.name !== 'string' || typeof item.mimeType !== 'string' || !isSaneDay(item.addedOn)) {
      return null;
    }
    const attachment: Attachment = { id: item.id, name: item.name, mimeType: item.mimeType, addedOn: item.addedOn };
    if (item.size !== undefined) attachment.size = item.size as number;
    if (item.uri !== undefined) attachment.uri = item.uri as string;
    attachments.push(attachment);
  }
  return attachmentsError(attachments) === null ? attachments : null;
}

function parseTransaction(value: unknown): Transaction | null {
  if (!isRecord(value)) return null;
  const template = parseTemplate(value);
  const { id, date, recurringId, importId, status } = value;
  const attachments = parseAttachments(value.attachments);
  if (template === null || attachments === null || !isId(id) || !isSaneDay(date)) return null;
  if ((recurringId !== undefined && !isId(recurringId)) || (importId !== undefined && !isId(importId))) return null;
  if (status !== undefined && status !== 'cleared' && status !== 'reconciled') return null;
  const transaction: Transaction = { id, date, ...template };
  if (recurringId !== undefined) transaction.recurringId = recurringId;
  if (importId !== undefined) transaction.importId = importId;
  if (attachments !== undefined) transaction.attachments = attachments;
  if (status !== undefined) transaction.status = status;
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

function parseRecurring(value: unknown): RecurringRule | null {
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

function parseTarget(value: unknown): EnvelopeTarget | null {
  if (!isRecord(value)) return null;
  const { categoryId, kind, amount, everyMonths, dueMonth } = value;
  if (!isId(categoryId) || !isPositive(amount)) return null;
  if (kind === 'monthly' || kind === 'refill') return { categoryId, kind, amount };
  if (kind !== 'periodic' || !isMonthKey(dueMonth)) return null;
  if (typeof everyMonths !== 'number' || !Number.isInteger(everyMonths) || everyMonths < 1 || everyMonths > MAX_EVERY_MONTHS) return null;
  return { categoryId, kind, amount, everyMonths, dueMonth };
}

function parseHolding(value: unknown): Holding | null {
  if (!isRecord(value)) return null;
  const { id, name, symbol, assetClass, targetBps } = value;
  if (!isId(id) || !isText(name, MAX_TEXT) || !isText(symbol, 12) || !ASSET_CLASSES.some((item) => item.value === assetClass)) return null;
  const holding: Holding = { id, name, symbol, assetClass: assetClass as Holding['assetClass'] };
  if (targetBps !== undefined) {
    if (typeof targetBps !== 'number' || !Number.isInteger(targetBps) || targetBps < 0 || targetBps > 10_000) return null;
    holding.targetBps = targetBps;
  }
  return holding;
}

function parseTrade(value: unknown): Trade | null {
  if (!isRecord(value)) return null;
  const { id, holdingId, date, kind, quantity, amount, fee } = value;
  if (!isId(id) || !isId(holdingId) || !isSaneDay(date) || !isPositive(amount) || !isMoney(fee) || fee < 0) return null;
  if (typeof quantity !== 'number' || !Number.isSafeInteger(quantity) || quantity < 0 || quantity > MAX_QUANTITY) return null;
  if (kind === 'dividend' ? quantity !== 0 : (kind !== 'buy' && kind !== 'sell') || quantity === 0) return null;
  return { id, holdingId, date, kind: kind as Trade['kind'], quantity, amount, fee };
}

function parseQuote(value: unknown): Quote | null {
  if (!isRecord(value)) return null;
  const { id, holdingId, date, price } = value;
  if (!isId(id) || !isId(holdingId) || !isSaneDay(date) || !isPositive(price)) return null;
  return { id, holdingId, date, price };
}

function parsePerson(value: unknown): Person | null {
  if (!isRecord(value)) return null;
  const { id, name, archived } = value;
  if (!isId(id) || !isText(name, MAX_TEXT) || typeof archived !== 'boolean') return null;
  return { id, name, archived };
}

function parseShared(value: unknown): SharedEntry | null {
  if (!isRecord(value) || !Array.isArray(value.shares)) return null;
  const { id, kind, date, description, paidBy, amount, group } = value;
  if (!isId(id) || (kind !== 'expense' && kind !== 'settlement') || !isSaneDay(date) || !isText(description, MAX_NOTE)) return null;
  if (!isId(paidBy) || !isPositive(amount) || (group !== undefined && (!isText(group, MAX_TEXT) || group === ''))) return null;
  const shares: Share[] = [];
  for (const item of value.shares) {
    if (!isRecord(item) || !isId(item.personId) || !isPositive(item.amount)) return null;
    shares.push({ personId: item.personId, amount: item.amount });
  }
  if (shares.length === 0 || shares.length > MAX_PARTICIPANTS || new Set(shares.map((share) => share.personId)).size !== shares.length) return null;
  if (shares.reduce((total, share) => total + share.amount, 0) !== amount) return null;
  if (kind === 'settlement' && (shares.length !== 1 || shares[0].personId === paidBy)) return null;
  const entry: SharedEntry = { id, kind, date, description, paidBy, amount, shares };
  if (group !== undefined) entry.group = group;
  return entry;
}

const isColumn = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= -1 && value < 1000;

function parseAmountColumns(value: unknown): AmountColumns | null {
  if (!isRecord(value)) return null;
  const { mode, column, invert, debit, credit, direction } = value;
  if (mode === 'signed' && isColumn(column) && typeof invert === 'boolean') return { mode, column, invert };
  if (mode === 'split' && isColumn(debit) && isColumn(credit)) return { mode, debit, credit };
  if (mode === 'direction' && isColumn(column) && isColumn(direction)) return { mode, column, direction };
  return null;
}

function parseMapping(value: unknown): ColumnMapping | null {
  if (!isRecord(value)) return null;
  const { hasHeader, date, dateFormat, decimal, payee, notes } = value;
  const amount = parseAmountColumns(value.amount);
  if (
    typeof hasHeader !== 'boolean' ||
    !isColumn(date) ||
    !DATE_FORMATS.some((item) => item.format === dateFormat) ||
    (decimal !== '.' && decimal !== ',') ||
    !isColumn(payee) ||
    !Array.isArray(notes) ||
    !notes.every(isColumn) ||
    amount === null
  ) {
    return null;
  }
  return { hasHeader, date, dateFormat: dateFormat as ColumnMapping['dateFormat'], amount, decimal, payee, notes };
}

function parseProfile(value: unknown): ImportProfile | null {
  if (!isRecord(value)) return null;
  const { signature, accountId } = value;
  const mapping = parseMapping(value.mapping);
  if (typeof signature !== 'string' || signature.length > 5000 || !isId(accountId) || mapping === null) return null;
  return { signature, accountId, mapping };
}

function parseImport(value: unknown): ImportRecord | null {
  if (!isRecord(value)) return null;
  const { id, accountId, importedOn, count } = value;
  if (!isId(id) || !isId(accountId) || !isSaneDay(importedOn) || !isPositive(count)) return null;
  return { id, accountId, importedOn, count };
}

function parseRule(value: unknown): CategoryRule | null {
  if (!isRecord(value)) return null;
  const { id, payeeContains, kind, minAmount, maxAmount, accountId, categoryId, renameTo } = value;
  if (!isId(id) || !isText(payeeContains, MAX_TEXT) || !isId(categoryId)) return null;
  if (kind !== undefined && kind !== 'expense' && kind !== 'income') return null;
  if ((minAmount !== undefined && !isMoney(minAmount)) || (maxAmount !== undefined && !isMoney(maxAmount))) return null;
  if ((accountId !== undefined && !isId(accountId)) || (renameTo !== undefined && !isText(renameTo, MAX_TEXT))) return null;
  const rule: CategoryRule = { id, payeeContains, categoryId };
  if (kind !== undefined) rule.kind = kind;
  if (minAmount !== undefined) rule.minAmount = minAmount;
  if (maxAmount !== undefined) rule.maxAmount = maxAmount;
  if (accountId !== undefined) rule.accountId = accountId;
  if (renameTo !== undefined) rule.renameTo = renameTo;
  return rule;
}

function parseDebt(value: unknown): Debt | null {
  if (!isRecord(value)) return null;
  const { id, name, aprBps, minimum, accountId, balance, loan } = value;
  if (!isId(id) || !isText(name, MAX_TEXT) || !isPositive(minimum)) return null;
  if (typeof aprBps !== 'number' || !Number.isInteger(aprBps) || aprBps < 0 || aprBps > MAX_APR_BPS) return null;
  if ((accountId === undefined) === (balance === undefined)) return null;
  if (accountId !== undefined && !isId(accountId)) return null;
  if (balance !== undefined && (!isMoney(balance) || balance < 0)) return null;
  const debt: Debt = { id, name, aprBps, minimum };
  if (accountId !== undefined) debt.accountId = accountId;
  if (balance !== undefined) debt.balance = balance;
  if (loan !== undefined) {
    if (!isRecord(loan)) return null;
    const { principal, termMonths, firstPayment } = loan;
    if (!isPositive(principal) || typeof termMonths !== 'number' || !Number.isInteger(termMonths) || termMonths < 1 || termMonths > 600) return null;
    if (!isMonthKey(firstPayment)) return null;
    debt.loan = { principal, termMonths, firstPayment };
  }
  return debt;
}

function parseExchangeRate(value: unknown): ExchangeRate | null {
  if (!isRecord(value)) return null;
  const { id, date, from, to, rate } = value;
  if (!isId(id) || typeof from !== 'string' || typeof to !== 'string' || typeof date !== 'string' || typeof rate !== 'number') return null;
  const parsed = { id, date, from, to, rate };
  return rateError(parsed) === null && isSaneDay(date) ? parsed : null;
}

function parseReconciliation(value: unknown): Reconciliation | null {
  if (!isRecord(value)) return null;
  const { id, accountId, date, balance, count, adjustmentId } = value;
  if (!isId(id) || !isId(accountId) || !isSaneDay(date) || !isMoney(balance)) return null;
  if (typeof count !== 'number' || !Number.isInteger(count) || count < 0 || (adjustmentId !== undefined && !isId(adjustmentId))) return null;
  const record: Reconciliation = { id, accountId, date, balance, count };
  if (adjustmentId !== undefined) record.adjustmentId = adjustmentId;
  return record;
}

function parsePlanned(value: unknown): PlannedItem | null {
  if (!isRecord(value)) return null;
  const { id, date, kind, amount, accountId, categoryId, note } = value;
  if (!isId(id) || !isSaneDay(date) || (kind !== 'income' && kind !== 'expense') || !isPositive(amount) || !isId(accountId)) return null;
  if (!isText(note, MAX_NOTE) || (categoryId !== undefined && (kind !== 'expense' || !isId(categoryId)))) return null;
  const item: PlannedItem = { id, date, kind, amount, accountId, note };
  if (categoryId !== undefined) item.categoryId = categoryId;
  return item;
}

function parseForecast(value: unknown): ForecastSettings | null {
  if (!isRecord(value) || typeof value.budgetSpending !== 'boolean' || !isRecord(value.thresholds)) return null;
  const thresholds: Record<string, number> = {};
  for (const [accountId, amount] of Object.entries(value.thresholds)) {
    if (!isMoney(amount)) return null;
    thresholds[accountId] = amount;
  }
  return { thresholds, budgetSpending: value.budgetSpending };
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
function parseList<T>(
  value: unknown,
  parse: (item: unknown) => T | null,
  what: string,
  key: (item: T) => string = (item) => (item as { id: string }).id,
): T[] | string {
  if (!Array.isArray(value)) return `The save has no ${what} list.`;
  const items: T[] = [];
  for (const [index, item] of value.entries()) {
    const parsed = parse(item);
    if (parsed === null) return `${what[0].toUpperCase()}${what.slice(1)} #${index + 1} in the save is damaged.`;
    items.push(parsed);
  }
  const ids = items.map(key);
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
    categoryParts(template).some(
      (part) => !categories.has(part.categoryId) || (template.kind === 'expense' && isIncomeCategory(ledger, part.categoryId)),
    );
  const currencyOf = (id: string) => ledger.accounts.find((account) => account.id === id)?.currency ?? ledger.settings.currency;
  const transferMismatch = (template: TransactionTemplate) =>
    template.kind === 'transfer' && (currencyOf(template.accountId) !== currencyOf(template.toAccountId!)) !== (template.toAmount !== undefined);
  if ([...ledger.transactions, ...ledger.recurring.map((rule) => rule.template)].some(transferMismatch)) {
    return 'A transfer between currencies is missing the amount received.';
  }
  if (ledger.transactions.some(templateBroken)) return 'A transaction refers to something that is missing.';
  if (ledger.recurring.some((rule) => templateBroken(rule.template))) return 'A recurring rule refers to something that is missing.';
  if (ledger.rules.some((rule) => !categories.has(rule.categoryId) || (rule.accountId !== undefined && !accounts.has(rule.accountId)))) {
    return 'A categorization rule refers to something that is missing.';
  }
  if (ledger.debts.some((debt) => debt.accountId !== undefined && !accounts.has(debt.accountId))) {
    return 'A debt follows a missing account.';
  }
  if ([...ledger.importProfiles, ...ledger.imports, ...ledger.reconciliations].some((item) => !accounts.has(item.accountId))) {
    return 'An import refers to a missing account.';
  }
  if (ledger.planned.some((item) => !accounts.has(item.accountId) || (item.categoryId !== undefined && !categories.has(item.categoryId)))) {
    return 'A planned item refers to something that is missing.';
  }
  if (Object.keys(ledger.forecast.thresholds).some((id) => !accounts.has(id))) return 'A balance warning refers to a missing account.';
  if (ledger.goals.some((goal) => !categories.has(goal.categoryId) || isIncomeCategory(ledger, goal.categoryId))) {
    return 'A goal refers to a missing category.';
  }
  if (ledger.targets.some((target) => !categories.has(target.categoryId) || isIncomeCategory(ledger, target.categoryId))) {
    return 'A target refers to a missing category.';
  }
  const people = new Set([ME, ...ledger.people.map((person) => person.id)]);
  if (ledger.people.some((person) => person.id === ME)) return 'A person uses a reserved id.';
  if (ledger.shared.some((entry) => participants(entry).some((id) => !people.has(id)))) return 'A shared cost refers to a missing person.';
  const holdings = new Set(ledger.holdings.map((holding) => holding.id));
  if ([...ledger.trades, ...ledger.quotes].some((item) => !holdings.has(item.holdingId))) return 'A trade or price refers to a missing holding.';
  if (ledger.holdings.reduce((total, holding) => total + (holding.targetBps ?? 0), 0) > 10_000) return 'The holdings’ targets add up to more than 100%.';
  for (const id of holdings) {
    if (!replayLots(ledger.trades.filter((trade) => trade.holdingId === id)).ok) return 'A holding sells more units than it held.';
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
  const recurring = parseList(current.recurring, parseRecurring, 'recurring rules');
  const goals = parseList(current.goals, parseGoal, 'goals');
  const targets = parseList(current.targets, parseTarget, 'targets', (target) => target.categoryId);
  const people = parseList(current.people, parsePerson, 'people');
  const shared = parseList(current.shared, parseShared, 'shared costs');
  const holdings = parseList(current.holdings, parseHolding, 'holdings');
  const trades = parseList(current.trades, parseTrade, 'trades');
  const quotes = parseList(current.quotes, parseQuote, 'prices');
  const rules = parseList(current.rules, parseRule, 'rules');
  const debts = parseList(current.debts, parseDebt, 'debts');
  const rates = parseList(current.rates, parseExchangeRate, 'exchange rates');
  const reconciliations = parseList(current.reconciliations, parseReconciliation, 'reconciliations');
  const imports = parseList(current.imports, parseImport, 'imports');
  const planned = parseList(current.planned, parsePlanned, 'planned items');
  const importProfiles = Array.isArray(current.importProfiles) ? current.importProfiles.map(parseProfile) : null;
  if (importProfiles === null || importProfiles.some((profile) => profile === null)) {
    return { ok: false, error: 'A remembered statement layout in the save is damaged.' };
  }
  for (const list of [accounts, groups, categories, transactions, recurring, goals, targets, people, shared, holdings, trades, quotes, rules, debts, rates, reconciliations, imports, planned]) {
    if (typeof list === 'string') return { ok: false, error: list };
  }
  const assignments = parseAssignments(current.assignments);
  const settings = parseSettings(current.settings);
  const forecast = parseForecast(current.forecast);
  if (assignments === null || settings === null || forecast === null) return { ok: false, error: 'The save is missing required fields.' };

  const data = {
    accounts,
    groups,
    categories,
    transactions,
    recurring,
    goals,
    targets,
    people,
    shared,
    holdings,
    trades,
    quotes,
    rules,
    debts,
    rates,
    reconciliations,
    planned,
    forecast,
    importProfiles,
    imports,
    assignments,
    settings,
  } as Ledger;
  const error = consistencyError(data);
  return error === null ? { ok: true, version, data } : { ok: false, error };
}
