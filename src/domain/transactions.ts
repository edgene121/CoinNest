/** Transaction validation, balances and search. */
import { DayKey, isDayKey } from './date';
import { MAX_AMOUNT, Money } from './money';
import { attachmentsError } from './attachments';
import { Account, Category, CategoryGroup, Ledger, Transaction, TransactionTemplate } from './model';
import { categoryParts, splitsError, usesCategory } from './splits';
import { tagsError } from './tags';

export const MAX_TEXT = 80;
export const MAX_NOTE = 500;

/** How a transaction changes each account it touches. */
export function accountEffects(transaction: Transaction): { accountId: string; delta: Money }[] {
  switch (transaction.kind) {
    case 'income':
      return [{ accountId: transaction.accountId, delta: transaction.amount }];
    case 'expense':
      return [{ accountId: transaction.accountId, delta: -transaction.amount }];
    case 'transfer':
      return [
        { accountId: transaction.accountId, delta: -transaction.amount },
        { accountId: transaction.toAccountId!, delta: transaction.toAmount ?? transaction.amount },
      ];
  }
}

/**
 * Every account's balance at the end of `through` (or including everything when
 * omitted): the opening balance plus the effect of each transaction.
 */
export function balances(ledger: Pick<Ledger, 'accounts' | 'transactions'>, through?: DayKey): Map<string, Money> {
  const result = new Map<string, Money>();
  for (const account of ledger.accounts) {
    result.set(account.id, through === undefined || account.openedOn <= through ? account.openingBalance : 0);
  }
  for (const transaction of ledger.transactions) {
    if (through !== undefined && transaction.date > through) continue;
    for (const { accountId, delta } of accountEffects(transaction)) {
      result.set(accountId, (result.get(accountId) ?? 0) + delta);
    }
  }
  return result;
}

export function groupOf(groups: readonly CategoryGroup[], category: Category): CategoryGroup | undefined {
  return groups.find((group) => group.id === category.groupId);
}

/** True when the category belongs to an income group. */
export function isIncomeCategory(ledger: Pick<Ledger, 'groups' | 'categories'>, categoryId: string): boolean {
  const category = ledger.categories.find((item) => item.id === categoryId);
  return category !== undefined && groupOf(ledger.groups, category)?.kind === 'income';
}

/**
 * Why a transaction (or a recurring rule's template) cannot be saved, or null if
 * it can. `ignoreClosed` lets old transactions on a since-closed account be edited.
 */
export function templateError(
  ledger: Pick<Ledger, 'accounts' | 'groups' | 'categories' | 'settings'>,
  draft: TransactionTemplate,
  options: { ignoreClosed?: readonly string[] } = {},
): string | null {
  if (!Number.isSafeInteger(draft.amount) || draft.amount <= 0) return 'The amount must be more than zero.';
  if (draft.amount > MAX_AMOUNT) return 'That amount is too large.';
  const usable = (id: string | undefined): Account | undefined => {
    const account = ledger.accounts.find((item) => item.id === id);
    return account && (!account.closed || options.ignoreClosed?.includes(account.id)) ? account : undefined;
  };
  if (usable(draft.accountId) === undefined) return 'Choose an open account.';
  if (draft.kind === 'transfer' && draft.splits !== undefined) return 'Transfers cannot be split.';
  if (draft.tags !== undefined && tagsError(draft.tags) !== null) return tagsError(draft.tags);
  if (draft.payee.length > MAX_TEXT) return `Keep the payee under ${MAX_TEXT} characters.`;
  if (draft.note.length > MAX_NOTE) return `Keep the note under ${MAX_NOTE} characters.`;

  if (draft.kind === 'transfer') {
    if (usable(draft.toAccountId) === undefined) return 'Choose an open account to transfer to.';
    if (draft.toAccountId === draft.accountId) return 'A transfer needs two different accounts.';
    if (draft.categoryId !== undefined) return 'Transfers have no category.';
    const currencyOf = (id: string | undefined) => ledger.accounts.find((item) => item.id === id)?.currency ?? ledger.settings.currency;
    const crossing = currencyOf(draft.accountId) !== currencyOf(draft.toAccountId);
    if (crossing && (draft.toAmount === undefined || !Number.isSafeInteger(draft.toAmount) || draft.toAmount <= 0 || draft.toAmount > MAX_AMOUNT)) {
      return 'Enter the amount that arrived in the other currency.';
    }
    if (!crossing && draft.toAmount !== undefined) return 'Both accounts use the same currency.';
    return null;
  }
  if (draft.toAccountId !== undefined || draft.toAmount !== undefined) return 'Only transfers go to a second account.';
  if (draft.splits !== undefined) {
    if (draft.categoryId !== undefined) return 'A split transaction takes its categories from its parts.';
    return splitsError(ledger, draft.kind, draft.amount, draft.splits);
  }
  const category = ledger.categories.find((item) => item.id === draft.categoryId);
  if (category === undefined) return 'Choose a category.';
  if (draft.kind === 'expense' && groupOf(ledger.groups, category)?.kind !== 'expense') {
    return 'Spending needs a spending category.';
  }
  return null;
}

/** Checks the parts of a transaction that are not about money: tags and attachments. */
function extrasError(transaction: Omit<Transaction, 'id'>): string | null {
  if (transaction.tags !== undefined) {
    const error = tagsError(transaction.tags);
    if (error !== null) return error;
  }
  return transaction.attachments === undefined ? null : attachmentsError(transaction.attachments);
}

export function transactionError(
  ledger: Pick<Ledger, 'accounts' | 'groups' | 'categories' | 'settings'>,
  transaction: Omit<Transaction, 'id'>,
  options: { ignoreClosed?: readonly string[] } = {},
): string | null {
  if (!isDayKey(transaction.date)) return 'Enter the date as YYYY-MM-DD.';
  if (transaction.kind === 'transfer' && transaction.splits !== undefined) return 'Transfers cannot be split.';
  return templateError(ledger, transaction, options) ?? extrasError(transaction);
}

/** Newest first; on the same day, the most recently added first. */
export function sortTransactions(transactions: readonly Transaction[]): Transaction[] {
  return transactions
    .map((transaction, index) => ({ transaction, index }))
    .sort((a, b) => (a.transaction.date === b.transaction.date ? b.index - a.index : a.transaction.date < b.transaction.date ? 1 : -1))
    .map(({ transaction }) => transaction);
}

export interface TransactionFilter {
  /** Matched case-insensitively against payee, note and category name. */
  text?: string;
  kind?: Transaction['kind'];
  /** Matches either side of a transfer. */
  accountId?: string;
  categoryId?: string;
  tag?: string;
  /** 'uncleared' matches transactions not yet checked against a statement. */
  status?: 'uncleared' | 'cleared' | 'reconciled';
  from?: DayKey;
  to?: DayKey;
  minAmount?: Money;
  maxAmount?: Money;
}

export function filterTransactions(ledger: Ledger, filter: TransactionFilter): Transaction[] {
  const needle = filter.text?.trim().toLowerCase() ?? '';
  const names = new Map(ledger.categories.map((category) => [category.id, category.name.toLowerCase()]));
  return sortTransactions(ledger.transactions).filter((transaction) => {
    if (filter.kind !== undefined && transaction.kind !== filter.kind) return false;
    if (
      filter.accountId !== undefined &&
      transaction.accountId !== filter.accountId &&
      transaction.toAccountId !== filter.accountId
    ) {
      return false;
    }
    if (filter.categoryId !== undefined && !usesCategory(transaction, filter.categoryId)) return false;
    if (filter.tag !== undefined && !transaction.tags?.includes(filter.tag)) return false;
    if (filter.status !== undefined && (transaction.status ?? 'uncleared') !== filter.status) return false;
    if (filter.from !== undefined && transaction.date < filter.from) return false;
    if (filter.to !== undefined && transaction.date > filter.to) return false;
    if (filter.minAmount !== undefined && transaction.amount < filter.minAmount) return false;
    if (filter.maxAmount !== undefined && transaction.amount > filter.maxAmount) return false;
    if (needle === '') return true;
    const categories = categoryParts(transaction).map((part) => names.get(part.categoryId) ?? '');
    const splitNotes = (transaction.splits ?? []).map((split) => split.note.toLowerCase());
    const tags = (transaction.tags ?? []).map((tag) => `#${tag}`);
    return [transaction.payee.toLowerCase(), transaction.note.toLowerCase(), ...categories, ...splitNotes, ...tags].some((field) =>
      field.includes(needle),
    );
  });
}

/** Payees used before, most frequent first, for suggestions while typing. */
export function payeeSuggestions(transactions: readonly Transaction[], prefix: string, limit = 5): string[] {
  const start = prefix.trim().toLowerCase();
  if (start === '') return [];
  const counts = new Map<string, number>();
  for (const { payee } of transactions) {
    if (payee !== '' && payee.toLowerCase().startsWith(start) && payee.toLowerCase() !== start) {
      counts.set(payee, (counts.get(payee) ?? 0) + 1);
    }
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([payee]) => payee);
}
