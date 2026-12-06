/**
 * Split transactions: one payment divided between categories, such as a
 * supermarket receipt that is part groceries and part household. Everything
 * that looks at categories goes through `categoryParts`, so a split counts in
 * each of its categories and a plain transaction in its one.
 */
import { MAX_AMOUNT, Money, allocate, sum } from './money';
import { Ledger, Split, Transaction } from './model';
import { MAX_NOTE, groupOf } from './transactions';

export const MAX_SPLITS = 30;

export interface CategoryPart {
  categoryId: string;
  amount: Money;
}

/** The categories a transaction counts in, with the amount in each. Transfers have none. */
export function categoryParts(transaction: Pick<Transaction, 'kind' | 'amount' | 'categoryId' | 'splits'>): CategoryPart[] {
  if (transaction.kind === 'transfer') return [];
  if (transaction.splits !== undefined) return transaction.splits.map(({ categoryId, amount }) => ({ categoryId, amount }));
  return transaction.categoryId === undefined ? [] : [{ categoryId: transaction.categoryId, amount: transaction.amount }];
}

export function usesCategory(transaction: Pick<Transaction, 'kind' | 'amount' | 'categoryId' | 'splits'>, categoryId: string): boolean {
  return categoryParts(transaction).some((part) => part.categoryId === categoryId);
}

/** Why a split cannot be saved, or null. Checked as part of every transaction. */
export function splitsError(
  ledger: Pick<Ledger, 'groups' | 'categories'>,
  kind: Transaction['kind'],
  amount: Money,
  splits: readonly Split[],
): string | null {
  if (kind === 'transfer') return 'Transfers cannot be split.';
  if (splits.length < 2) return 'A split needs at least two parts.';
  if (splits.length > MAX_SPLITS) return `A split can have at most ${MAX_SPLITS} parts.`;
  for (const [index, split] of splits.entries()) {
    if (!Number.isSafeInteger(split.amount) || split.amount <= 0 || split.amount > MAX_AMOUNT) {
      return `Part ${index + 1} needs an amount above zero.`;
    }
    if (split.note.length > MAX_NOTE) return `Keep the note of part ${index + 1} under ${MAX_NOTE} characters.`;
    const category = ledger.categories.find((item) => item.id === split.categoryId);
    if (category === undefined) return `Choose a category for part ${index + 1}.`;
    if (kind === 'expense' && groupOf(ledger.groups, category)?.kind !== 'expense') {
      return `Part ${index + 1} is spending, so it needs a spending category.`;
    }
  }
  const total = sum(splits.map((split) => split.amount));
  if (total !== amount) return `The parts add up to ${total} but the transaction is ${amount} (in minor units).`;
  return null;
}

/**
 * Spreads a new total over existing parts in proportion, so a split stays valid
 * when its total changes (for example after converting to another currency).
 */
export function rescaleSplits(splits: readonly Split[], total: Money): Split[] {
  const amounts = allocate(total, splits.map((split) => split.amount));
  return splits.map((split, index) => ({ ...split, amount: amounts[index] }));
}

/** What remains to be given a category while a split is being entered. */
export function unallocated(amount: Money, splits: readonly Pick<Split, 'amount'>[]): Money {
  return amount - sum(splits.map((split) => split.amount));
}

/**
 * Merges parts that share a category, keeping the first note that is not empty,
 * and turns a split left with a single category back into a plain transaction.
 */
export function tidySplits<T extends Pick<Transaction, 'categoryId' | 'splits'>>(transaction: T): T {
  if (transaction.splits === undefined) return transaction;
  const merged: Split[] = [];
  for (const split of transaction.splits) {
    const same = merged.find((item) => item.categoryId === split.categoryId);
    if (same === undefined) merged.push({ ...split });
    else {
      same.amount += split.amount;
      if (same.note === '') same.note = split.note;
    }
  }
  const { splits: _old, ...rest } = transaction;
  if (merged.length === 1) return { ...rest, categoryId: merged[0].categoryId } as T;
  return { ...rest, splits: merged } as T;
}

/** Points every part using `from` at `to`, then tidies. Used when a category is merged into another. */
export function remapSplits<T extends Pick<Transaction, 'categoryId' | 'splits'>>(transaction: T, from: string, to: string): T {
  if (transaction.splits === undefined || !transaction.splits.some((split) => split.categoryId === from)) return transaction;
  return tidySplits({
    ...transaction,
    splits: transaction.splits.map((split) => (split.categoryId === from ? { ...split, categoryId: to } : split)),
  });
}
