/**
 * Tags cut across categories: "vacation-2026" can mark dining, transport and
 * lodging alike. A tag is lower case, starts with a letter or digit, and uses
 * only letters, digits, "-" and "_".
 */
import { DayKey } from './date';
import { Money, allocate } from './money';
import { Ledger, Transaction } from './model';
import { categoryParts } from './splits';
import { isIncomeCategory } from './transactions';

export const MAX_TAGS = 10;
export const MAX_TAG_LENGTH = 30;
const TAG_PATTERN = /^[\p{L}\p{N}][\p{L}\p{N}_-]*$/u;

/** "#Summer Trip" → "summer-trip"; null when nothing usable is left. */
export function normalizeTag(text: string): string | null {
  const tag = text
    .trim()
    .replace(/^#+/, '')
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^\p{L}\p{N}_-]/gu, '')
    .replace(/-{2,}/g, '-')
    .replace(/^[-_]+|[-_]+$/g, '');
  return tag === '' ? null : tag.slice(0, MAX_TAG_LENGTH);
}

export function isTag(value: unknown): value is string {
  return typeof value === 'string' && value.length <= MAX_TAG_LENGTH && TAG_PATTERN.test(value) && value === value.toLowerCase();
}

/** Reads tags typed as "trip, #food work" into ["trip", "food", "work"], without repeats. */
export function parseTags(text: string): string[] {
  const tags: string[] = [];
  for (const piece of text.split(/[,;\s]+/)) {
    const tag = normalizeTag(piece);
    if (tag !== null && !tags.includes(tag)) tags.push(tag);
  }
  return tags;
}

export function tagsError(tags: readonly string[]): string | null {
  if (tags.length > MAX_TAGS) return `Use at most ${MAX_TAGS} tags.`;
  if (!tags.every(isTag)) return 'Tags use letters, digits, "-" and "_" only.';
  if (new Set(tags).size !== tags.length) return 'A tag is repeated.';
  return null;
}

/** Every tag in use with how many transactions carry it, most used first. */
export function allTags(ledger: Pick<Ledger, 'transactions'>): { tag: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const transaction of ledger.transactions) for (const tag of transaction.tags ?? []) counts.set(tag, (counts.get(tag) ?? 0) + 1);
  return [...counts.entries()].map(([tag, count]) => ({ tag, count })).sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
}

/** Tags starting with what is being typed, most used first, leaving out ones already chosen. */
export function tagSuggestions(ledger: Pick<Ledger, 'transactions'>, typed: string, chosen: readonly string[], limit = 6): string[] {
  const start = normalizeTag(typed) ?? '';
  return allTags(ledger)
    .map((entry) => entry.tag)
    .filter((tag) => tag.startsWith(start) && !chosen.includes(tag))
    .slice(0, limit);
}

function withTags(transaction: Transaction, tags: string[]): Transaction {
  const { tags: _old, ...rest } = transaction;
  return tags.length === 0 ? rest : { ...rest, tags };
}

/** Renames a tag everywhere; renaming onto an existing tag merges the two. */
export function renameTag(ledger: Ledger, from: string, to: string): Ledger {
  const target = normalizeTag(to);
  if (target === null) throw new Error('Enter a tag name.');
  if (target === from) return ledger;
  return {
    ...ledger,
    transactions: ledger.transactions.map((transaction) => {
      if (!transaction.tags?.includes(from)) return transaction;
      const tags = transaction.tags.map((tag) => (tag === from ? target : tag));
      return withTags(transaction, [...new Set(tags)]);
    }),
  };
}

export function deleteTag(ledger: Ledger, tag: string): Ledger {
  return {
    ...ledger,
    transactions: ledger.transactions.map((transaction) =>
      transaction.tags?.includes(tag) ? withTags(transaction, transaction.tags.filter((item) => item !== tag)) : transaction,
    ),
  };
}

export interface TagTotals {
  tag: string;
  /** Spending net of refunds. */
  spent: Money;
  income: Money;
  count: number;
}

/**
 * Income and spending per tag between two days, in the ledger's own amounts
 * (callers convert first for other currencies). Transfers are left out.
 */
export function totalsByTag(ledger: Ledger, from: DayKey, to: DayKey): TagTotals[] {
  const totals = new Map<string, TagTotals>();
  for (const transaction of ledger.transactions) {
    if (transaction.tags === undefined || transaction.date < from || transaction.date > to || transaction.kind === 'transfer') continue;
    for (const tag of transaction.tags) {
      const entry = totals.get(tag) ?? { tag, spent: 0, income: 0, count: 0 };
      entry.count++;
      for (const part of categoryParts(transaction)) {
        if (transaction.kind === 'expense') entry.spent += part.amount;
        else if (isIncomeCategory(ledger, part.categoryId)) entry.income += part.amount;
        else entry.spent -= part.amount;
      }
      totals.set(tag, entry);
    }
  }
  return [...totals.values()].sort((a, b) => b.spent - a.spent || a.tag.localeCompare(b.tag));
}

/** Shares of a tag's spending by category, in basis points adding up to 10,000. */
export function tagBreakdown(ledger: Ledger, tag: string, from: DayKey, to: DayKey): { categoryId: string; spent: Money; share: number }[] {
  const spent = new Map<string, Money>();
  for (const transaction of ledger.transactions) {
    if (!transaction.tags?.includes(tag) || transaction.date < from || transaction.date > to) continue;
    for (const part of categoryParts(transaction)) {
      if (transaction.kind === 'income' && isIncomeCategory(ledger, part.categoryId)) continue;
      const delta = transaction.kind === 'expense' ? part.amount : -part.amount;
      spent.set(part.categoryId, (spent.get(part.categoryId) ?? 0) + delta);
    }
  }
  const rows = [...spent.entries()].filter(([, amount]) => amount > 0).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const shares = allocate(10_000, rows.map(([, amount]) => amount));
  return rows.map(([categoryId, amount], index) => ({ categoryId, spent: amount, share: shares[index] }));
}
