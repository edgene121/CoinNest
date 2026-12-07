/**
 * Every change the app can make to a ledger. Each rule returns a new ledger and
 * leaves its input untouched; invalid requests throw, because the screens check
 * drafts with the matching `...Error` function before calling these.
 */
import { DayKey, isDayKey } from './date';
import { GoalDraft, goalError } from './goals';
import { MAX_AMOUNT, Money, findCurrency } from './money';
import {
  Account,
  AccountKind,
  Category,
  CategoryGroup,
  GroupKind,
  Ledger,
  RecurringRule,
  Settings,
  Transaction,
} from './model';
import { changesReconciled } from './reconcile';
import { RecurringDraft, firstIndexAfter, occurrence, recurringError } from './recurring';
import { remapSplits, tidySplits, usesCategory } from './splits';
import { normalizeTag } from './tags';
import { MAX_TEXT, balances, transactionError } from './transactions';

function fail(error: string | null): void {
  if (error !== null) throw new Error(error);
}

const replaceById = <T extends { id: string }>(items: readonly T[], next: T): T[] =>
  items.map((item) => (item.id === next.id ? next : item));

function nameError(name: string, what: string): string | null {
  if (name.trim() === '') return `Give the ${what} a name.`;
  if (name.length > MAX_TEXT) return `Keep the name under ${MAX_TEXT} characters.`;
  return null;
}

// ---------------------------------------------------------------- accounts

export interface AccountDraft {
  name: string;
  kind: AccountKind;
  openingBalance: Money;
  openedOn: DayKey;
  /** Absent for the budget currency. */
  currency?: string;
}

export function accountError(ledger: Ledger, draft: AccountDraft, id?: string): string | null {
  const error = nameError(draft.name, 'account');
  if (error !== null) return error;
  const lower = draft.name.trim().toLowerCase();
  if (ledger.accounts.some((account) => account.id !== id && account.name.trim().toLowerCase() === lower)) {
    return 'Another account already has that name.';
  }
  if (!Number.isSafeInteger(draft.openingBalance) || Math.abs(draft.openingBalance) > MAX_AMOUNT) {
    return 'That opening balance is too large.';
  }
  if (!isDayKey(draft.openedOn)) return 'Enter the opening date as YYYY-MM-DD.';
  // A new account (no id yet) has no transactions of its own.
  const earliest = ledger.transactions
    .filter((transaction) => id !== undefined && (transaction.accountId === id || transaction.toAccountId === id))
    .reduce<DayKey | null>((first, transaction) => (first === null || transaction.date < first ? transaction.date : first), null);
  if (earliest !== null && draft.openedOn > earliest) return `The account has transactions from ${earliest}.`;
  if (draft.currency !== undefined && findCurrency(draft.currency) === undefined) return 'Unknown currency.';
  const current = ledger.accounts.find((account) => account.id === id);
  const base = ledger.settings.currency;
  if (current !== undefined && (current.currency ?? base) !== (draft.currency ?? base) && earliest !== null) {
    return 'The currency cannot change once the account has transactions.';
  }
  return null;
}

/** An account in the budget currency stores no currency, so it keeps following the budget's. */
function withoutBaseCurrency(ledger: Ledger, draft: AccountDraft): AccountDraft {
  const { currency, ...rest } = draft;
  return currency === undefined || currency === ledger.settings.currency ? rest : { ...rest, currency };
}

export function addAccount(ledger: Ledger, draft: AccountDraft, id: string): Ledger {
  fail(accountError(ledger, draft));
  const account: Account = { id, ...withoutBaseCurrency(ledger, draft), name: draft.name.trim(), closed: false };
  return { ...ledger, accounts: [...ledger.accounts, account] };
}

export function editAccount(ledger: Ledger, id: string, draft: AccountDraft): Ledger {
  const current = ledger.accounts.find((account) => account.id === id);
  if (current === undefined) throw new Error(`No account ${id}`);
  fail(accountError(ledger, draft, id));
  const { currency: _old, ...rest } = current;
  return { ...ledger, accounts: replaceById(ledger.accounts, { ...rest, ...withoutBaseCurrency(ledger, draft), name: draft.name.trim() }) };
}

/** Why an account cannot be closed: money left in it, or recurring rules still using it. */
export function closeAccountError(ledger: Ledger, id: string): string | null {
  if ((balances(ledger).get(id) ?? 0) !== 0) return 'Move the balance out before closing the account.';
  if (ledger.recurring.some((rule) => rule.template.accountId === id || rule.template.toAccountId === id)) {
    return 'Recurring transactions still use this account.';
  }
  return null;
}

export function setAccountClosed(ledger: Ledger, id: string, closed: boolean): Ledger {
  if (closed) fail(closeAccountError(ledger, id));
  return { ...ledger, accounts: ledger.accounts.map((account) => (account.id === id ? { ...account, closed } : account)) };
}

/** Only an account nothing refers to can be deleted; others can be closed. */
export function deleteAccountError(ledger: Ledger, id: string): string | null {
  if (ledger.transactions.some((transaction) => transaction.accountId === id || transaction.toAccountId === id)) {
    return 'The account has transactions. Close it instead.';
  }
  if (ledger.recurring.some((rule) => rule.template.accountId === id || rule.template.toAccountId === id)) {
    return 'Recurring transactions still use this account.';
  }
  if (ledger.debts.some((debt) => debt.accountId === id)) return 'A debt follows this account.';
  return null;
}

export function deleteAccount(ledger: Ledger, id: string): Ledger {
  fail(deleteAccountError(ledger, id));
  return {
    ...ledger,
    accounts: ledger.accounts.filter((account) => account.id !== id),
    // Rules limited to the account and layouts remembered for it go with it.
    rules: ledger.rules.filter((rule) => rule.accountId !== id),
    importProfiles: ledger.importProfiles.filter((profile) => profile.accountId !== id),
    imports: ledger.imports.filter((record) => record.accountId !== id),
    reconciliations: ledger.reconciliations.filter((record) => record.accountId !== id),
    planned: ledger.planned.filter((item) => item.accountId !== id),
    forecast: { ...ledger.forecast, thresholds: Object.fromEntries(Object.entries(ledger.forecast.thresholds).filter(([key]) => key !== id)) },
  };
}

// ---------------------------------------------------------------- categories

export function addGroup(ledger: Ledger, name: string, kind: GroupKind, id: string): Ledger {
  fail(nameError(name, 'group'));
  const group: CategoryGroup = { id, name: name.trim(), kind };
  return { ...ledger, groups: [...ledger.groups, group] };
}

export function renameGroup(ledger: Ledger, id: string, name: string): Ledger {
  fail(nameError(name, 'group'));
  return { ...ledger, groups: ledger.groups.map((group) => (group.id === id ? { ...group, name: name.trim() } : group)) };
}

export function deleteGroup(ledger: Ledger, id: string): Ledger {
  if (ledger.categories.some((category) => category.groupId === id)) {
    throw new Error('Move or delete the categories in this group first.');
  }
  return { ...ledger, groups: ledger.groups.filter((group) => group.id !== id) };
}

export interface CategoryDraft {
  name: string;
  groupId: string;
}

export function categoryError(ledger: Ledger, draft: CategoryDraft, id?: string): string | null {
  const error = nameError(draft.name, 'category');
  if (error !== null) return error;
  const group = ledger.groups.find((item) => item.id === draft.groupId);
  if (group === undefined) return 'Choose a group.';
  const current = ledger.categories.find((category) => category.id === id);
  if (current !== undefined) {
    const before = ledger.groups.find((item) => item.id === current.groupId);
    // Moving between income and spending would change what past transactions mean.
    if (before !== undefined && before.kind !== group.kind) return 'Income and spending categories cannot swap sides.';
  }
  const lower = draft.name.trim().toLowerCase();
  if (ledger.categories.some((category) => category.id !== id && category.name.trim().toLowerCase() === lower)) {
    return 'Another category already has that name.';
  }
  return null;
}

export function addCategory(ledger: Ledger, draft: CategoryDraft, id: string): Ledger {
  fail(categoryError(ledger, draft));
  const category: Category = { id, groupId: draft.groupId, name: draft.name.trim(), hidden: false };
  return { ...ledger, categories: [...ledger.categories, category] };
}

export function editCategory(ledger: Ledger, id: string, draft: CategoryDraft): Ledger {
  fail(categoryError(ledger, draft, id));
  return {
    ...ledger,
    categories: ledger.categories.map((category) =>
      category.id === id ? { ...category, groupId: draft.groupId, name: draft.name.trim() } : category,
    ),
  };
}

export function setCategoryHidden(ledger: Ledger, id: string, hidden: boolean): Ledger {
  return { ...ledger, categories: ledger.categories.map((category) => (category.id === id ? { ...category, hidden } : category)) };
}

/** True when deleting the category needs somewhere to move its history. */
export function categoryInUse(ledger: Ledger, id: string): boolean {
  return (
    ledger.transactions.some((transaction) => usesCategory(transaction, id)) ||
    ledger.recurring.some((rule) => usesCategory(rule.template, id)) ||
    Object.values(ledger.assignments).some((row) => row[id] !== undefined) ||
    ledger.goals.some((goal) => goal.categoryId === id) ||
    ledger.rules.some((rule) => rule.categoryId === id)
  );
}

/**
 * Deletes a category. Its transactions, assignments, recurring rules, goals and
 * categorization rules
 * move to `mergeInto`, which must be on the same side (income or spending).
 */
export function deleteCategory(ledger: Ledger, id: string, mergeInto?: string): Ledger {
  const category = ledger.categories.find((item) => item.id === id);
  if (category === undefined) return ledger;
  const remaining = ledger.categories.filter((item) => item.id !== id);
  // Planned items only point at an envelope to avoid counting it twice; they follow a merge or forget the category.
  const movePlanned = (to?: string) =>
    ledger.planned.map((item) => {
      if (item.categoryId !== id) return item;
      const { categoryId: _old, ...rest } = item;
      return to === undefined ? rest : { ...rest, categoryId: to };
    });
  // A target follows a merge unless the receiving envelope has its own.
  const moveTargets = (to?: string) =>
    ledger.targets.flatMap((target) => {
      if (target.categoryId !== id) return [target];
      if (to === undefined || ledger.targets.some((other) => other.categoryId === to)) return [];
      return [{ ...target, categoryId: to }];
    });
  if (!categoryInUse(ledger, id)) return { ...ledger, categories: remaining, planned: movePlanned(), targets: moveTargets() };

  const target = ledger.categories.find((item) => item.id === mergeInto && item.id !== id);
  const kindOf = (item: Category) => ledger.groups.find((group) => group.id === item.groupId)?.kind;
  if (target === undefined || kindOf(target) !== kindOf(category)) {
    throw new Error('Choose a category on the same side to receive the history.');
  }
  const assignments: Ledger['assignments'] = {};
  for (const [month, row] of Object.entries(ledger.assignments)) {
    const { [id]: moved = 0, ...rest } = row;
    const merged = (rest[target.id] ?? 0) + moved;
    if (merged === 0) delete rest[target.id];
    else rest[target.id] = merged;
    if (Object.keys(rest).length > 0) assignments[month] = rest;
  }
  return {
    ...ledger,
    categories: remaining,
    planned: movePlanned(target.id),
    targets: moveTargets(target.id),
    assignments,
    transactions: ledger.transactions.map((transaction) =>
      transaction.categoryId === id ? { ...transaction, categoryId: target.id } : remapSplits(transaction, id, target.id),
    ),
    recurring: ledger.recurring.map((rule) =>
      rule.template.categoryId === id
        ? { ...rule, template: { ...rule.template, categoryId: target.id } }
        : { ...rule, template: remapSplits(rule.template, id, target.id) },
    ),
    goals: ledger.goals.map((goal) => (goal.categoryId === id ? { ...goal, categoryId: target.id } : goal)),
    rules: ledger.rules.map((rule) => (rule.categoryId === id ? { ...rule, categoryId: target.id } : rule)),
  };
}

// ---------------------------------------------------------------- transactions

/** What a form supplies. Attachments and cleared status are managed separately and survive edits. */
export type TransactionDraft = Omit<Transaction, 'id' | 'recurringId' | 'importId' | 'attachments' | 'status'>;

/** Drops fields that do not apply to the draft's kind, so switching kinds in a form leaves nothing behind. */
export function normalizeDraft<T extends Omit<TransactionDraft, 'date'>>(draft: T): T {
  const { toAccountId, categoryId, toAmount, splits, tags, ...rest } = draft;
  const base: Record<string, unknown> = { ...rest, payee: draft.payee.trim(), note: draft.note.trim() };
  const normalized = (tags ?? []).map(normalizeTag).filter((tag): tag is string => tag !== null);
  if (normalized.length > 0) base.tags = [...new Set(normalized)];
  if (draft.kind === 'transfer') {
    base.toAccountId = toAccountId;
    if (toAmount !== undefined) base.toAmount = toAmount;
    return base as T;
  }
  if (splits === undefined) return { ...base, categoryId } as T;
  // Parts in the same category are merged; a split left with one category becomes a plain transaction.
  return tidySplits({ ...base, splits: splits.map((split) => ({ ...split, note: split.note.trim() })) }) as unknown as T;
}

export function addTransaction(ledger: Ledger, draft: TransactionDraft, id: string): Ledger {
  const transaction: Transaction = { id, ...normalizeDraft(draft) };
  fail(transactionError(ledger, transaction));
  return { ...ledger, transactions: [...ledger.transactions, transaction] };
}

export function editTransaction(ledger: Ledger, id: string, draft: TransactionDraft): Ledger {
  const current = ledger.transactions.find((transaction) => transaction.id === id);
  if (current === undefined) throw new Error(`No transaction ${id}`);
  const next: Transaction = { id, ...normalizeDraft(draft) };
  if (current.recurringId !== undefined) next.recurringId = current.recurringId;
  if (current.importId !== undefined) next.importId = current.importId;
  if (current.attachments !== undefined) next.attachments = current.attachments;
  // A reconciled transaction whose effect on the account changes must be checked again.
  if (current.status !== undefined) next.status = changesReconciled(current, next) ? 'cleared' : current.status;
  // A closed account may still appear on the transactions it already had.
  const ignoreClosed = [current.accountId, current.toAccountId].filter((value): value is string => value !== undefined);
  fail(transactionError(ledger, next, { ignoreClosed }));
  return { ...ledger, transactions: replaceById(ledger.transactions, next) };
}

/** Deleting a generated transaction does not make its rule create it again. */
export function deleteTransaction(ledger: Ledger, id: string): Ledger {
  return { ...ledger, transactions: ledger.transactions.filter((transaction) => transaction.id !== id) };
}

// ---------------------------------------------------------------- recurring

export function addRecurring(ledger: Ledger, draft: RecurringDraft, id: string): Ledger {
  const normalized = { ...draft, template: normalizeDraft(draft.template) };
  fail(recurringError(ledger, normalized));
  const rule: RecurringRule = { id, ...normalized };
  return { ...ledger, recurring: [...ledger.recurring, rule] };
}

/**
 * Changes a rule from now on. Transactions it already created stay as they are,
 * and it will not create another one on or before the last date it generated.
 */
export function editRecurring(ledger: Ledger, id: string, draft: RecurringDraft): Ledger {
  const current = ledger.recurring.find((rule) => rule.id === id);
  if (current === undefined) throw new Error(`No recurring rule ${id}`);
  const normalized = { ...draft, template: normalizeDraft(draft.template) };
  fail(recurringError(ledger, normalized));
  const rule: RecurringRule = { id, ...normalized };
  if (current.lastGenerated !== undefined) {
    const n = firstIndexAfter(rule.frequency, rule.start, current.lastGenerated);
    // Remember the last date that must be skipped, if the new schedule has one at or before it.
    if (n > 0) rule.lastGenerated = occurrence(rule.frequency, rule.start, n - 1);
  }
  if (rule.end === undefined) delete rule.end;
  return { ...ledger, recurring: replaceById(ledger.recurring, rule) };
}

/** Removes a rule. The transactions it created stay. */
export function deleteRecurring(ledger: Ledger, id: string): Ledger {
  return { ...ledger, recurring: ledger.recurring.filter((rule) => rule.id !== id) };
}

// ---------------------------------------------------------------- goals

export function addGoal(ledger: Ledger, draft: GoalDraft, id: string): Ledger {
  fail(goalError(ledger, draft));
  return { ...ledger, goals: [...ledger.goals, { id, ...draft, name: draft.name.trim() }] };
}

export function editGoal(ledger: Ledger, id: string, draft: GoalDraft): Ledger {
  fail(goalError(ledger, draft));
  const goal = { id, ...draft, name: draft.name.trim() };
  if (goal.targetMonth === undefined) delete goal.targetMonth;
  return { ...ledger, goals: replaceById(ledger.goals, goal) };
}

export function deleteGoal(ledger: Ledger, id: string): Ledger {
  return { ...ledger, goals: ledger.goals.filter((goal) => goal.id !== id) };
}

// ---------------------------------------------------------------- settings

/** Whether any amount has been recorded, which pins the currency's number of decimals. */
export function hasMoney(ledger: Ledger): boolean {
  return (
    ledger.transactions.length > 0 ||
    ledger.goals.length > 0 ||
    ledger.recurring.length > 0 ||
    Object.keys(ledger.assignments).length > 0 ||
    ledger.accounts.some((account) => account.openingBalance !== 0)
  );
}

export function currencyError(ledger: Ledger, code: string): string | null {
  const next = findCurrency(code);
  if (next === undefined) return 'Unknown currency.';
  // Amounts are relabelled, not converted, which would scramble accounts kept in other currencies.
  if (code !== ledger.settings.currency && ledger.accounts.some((account) => account.currency !== undefined)) {
    return 'The budget currency cannot change while some accounts use their own currency.';
  }
  const current = findCurrency(ledger.settings.currency);
  if (current !== undefined && current.digits !== next.digits && hasMoney(ledger)) {
    return `${code} uses ${next.digits} decimals, so it can only be chosen before any amounts are entered.`;
  }
  return null;
}

export function updateSettings(ledger: Ledger, change: Partial<Settings>): Ledger {
  if (change.currency !== undefined && change.currency !== ledger.settings.currency) fail(currencyError(ledger, change.currency));
  return { ...ledger, settings: { ...ledger.settings, ...change } };
}
