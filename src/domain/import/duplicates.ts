/**
 * Duplicate detection for imported rows. A statement row is a duplicate of a
 * transaction already on the account when the money moved the same way by the
 * same amount on the same day; within a few days it is a possible duplicate,
 * since banks often post a few days after the user recorded the purchase.
 *
 * Every existing transaction can account for one row only, so two identical
 * coffees on one day in the statement against one recorded coffee leave one new.
 */
import { DayKey, daysBetween } from '../date';
import { Money } from '../money';
import { Transaction } from '../model';
import { normalizePayee } from './rules';

export type DuplicateKind = 'duplicate' | 'possible';

export interface Candidate {
  date: DayKey;
  /** Signed from the account's point of view: positive is money in. */
  amount: Money;
  payee: string;
}

/** The signed effect of a transaction on one account, or null if it does not touch it. */
export function effectOn(transaction: Transaction, accountId: string): Money | null {
  if (transaction.kind === 'transfer') {
    if (transaction.accountId === accountId) return -transaction.amount;
    if (transaction.toAccountId === accountId) return transaction.toAmount ?? transaction.amount;
    return null;
  }
  if (transaction.accountId !== accountId) return null;
  return transaction.kind === 'income' ? transaction.amount : -transaction.amount;
}

/** Share of words two payees have in common, from 0 to 1. Two empty payees count as alike. */
export function payeeSimilarity(a: string, b: string): number {
  const left = new Set(normalizePayee(a).split(' ').filter((word) => word !== ''));
  const right = new Set(normalizePayee(b).split(' ').filter((word) => word !== ''));
  if (left.size === 0 && right.size === 0) return 1;
  if (left.size === 0 || right.size === 0) return 0;
  let shared = 0;
  for (const word of left) if (right.has(word)) shared++;
  return shared / (left.size + right.size - shared);
}

export interface DuplicateMatch {
  kind: DuplicateKind;
  transactionId: string;
}

/**
 * Matches candidates against an account's transactions. Exact same-day matches
 * are claimed first across all candidates, then near-date matches, preferring
 * the closest date and the most similar payee.
 */
export function findDuplicates(
  transactions: readonly Transaction[],
  accountId: string,
  candidates: readonly Candidate[],
  windowDays = 3,
): (DuplicateMatch | null)[] {
  const pool = transactions
    .map((transaction) => ({ transaction, effect: effectOn(transaction, accountId) }))
    .filter((entry): entry is { transaction: Transaction; effect: Money } => entry.effect !== null);
  const claimed = new Set<string>();
  const result: (DuplicateMatch | null)[] = candidates.map(() => null);

  const pass = (kind: DuplicateKind, maxDays: number) => {
    candidates.forEach((candidate, index) => {
      if (result[index] !== null) return;
      let best: { id: string; score: number } | null = null;
      for (const { transaction, effect } of pool) {
        if (claimed.has(transaction.id) || effect !== candidate.amount) continue;
        const distance = Math.abs(daysBetween(candidate.date, transaction.date));
        if (distance > maxDays) continue;
        // Closer dates matter most; payee similarity breaks ties.
        const score = distance - payeeSimilarity(candidate.payee, transaction.payee);
        if (best === null || score < best.score) best = { id: transaction.id, score };
      }
      if (best !== null) {
        claimed.add(best.id);
        result[index] = { kind, transactionId: best.id };
      }
    });
  };
  pass('duplicate', 0);
  pass('possible', windowDays);
  return result;
}
