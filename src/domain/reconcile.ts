/**
 * Reconciling an account against a bank statement. The user ticks the
 * transactions that appear on the statement (cleared); when the cleared balance
 * matches the statement's closing balance they become reconciled, and later
 * edits to their amount, date or account are flagged.
 */
import { DayKey, isDayKey } from './date';
import { MAX_AMOUNT, Money } from './money';
import { ClearedStatus, Ledger, Reconciliation, Transaction } from './model';
import { effectOn } from './import/duplicates';
import { templateError } from './transactions';

export function setStatus(ledger: Ledger, transactionId: string, status: ClearedStatus | undefined): Ledger {
  return {
    ...ledger,
    transactions: ledger.transactions.map((transaction) => {
      if (transaction.id !== transactionId) return transaction;
      const { status: _old, ...rest } = transaction;
      return status === undefined ? rest : { ...rest, status };
    }),
  };
}

/** Flips a transaction between uncleared and cleared. Reconciled ones stay as they are. */
export function toggleCleared(ledger: Ledger, transactionId: string): Ledger {
  const transaction = ledger.transactions.find((item) => item.id === transactionId);
  if (transaction === undefined || transaction.status === 'reconciled') return ledger;
  return setStatus(ledger, transactionId, transaction.status === 'cleared' ? undefined : 'cleared');
}

export interface ReconcileState {
  accountId: string;
  statementDate: DayKey;
  statementBalance: Money;
  /** Opening balance plus every cleared or reconciled transaction on or before the statement date. */
  clearedBalance: Money;
  /** Statement balance minus cleared balance; zero when they agree. */
  difference: Money;
  /** Transactions on the account up to the statement date that are not cleared yet, oldest first. */
  uncleared: Transaction[];
  cleared: Transaction[];
}

export function reconcileState(ledger: Ledger, accountId: string, statementDate: DayKey, statementBalance: Money): ReconcileState {
  const account = ledger.accounts.find((item) => item.id === accountId);
  if (account === undefined) throw new Error(`No account ${accountId}`);
  let clearedBalance = account.openedOn <= statementDate ? account.openingBalance : 0;
  const uncleared: Transaction[] = [];
  const cleared: Transaction[] = [];
  for (const transaction of [...ledger.transactions].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))) {
    const effect = effectOn(transaction, accountId);
    if (effect === null || transaction.date > statementDate) continue;
    if (transaction.status === undefined) uncleared.push(transaction);
    else {
      cleared.push(transaction);
      clearedBalance += effect;
    }
  }
  return { accountId, statementDate, statementBalance, clearedBalance, difference: statementBalance - clearedBalance, uncleared, cleared };
}

/**
 * Uncleared transactions whose effects add up exactly to the difference, as a
 * hint for what is missing. Searches the most recent `limit` candidates by
 * meeting in the middle, so up to 24 candidates stay fast; returns the smallest
 * set found, or null.
 */
export function explainDifference(state: ReconcileState, limit = 24): Transaction[] | null {
  if (state.difference === 0) return [];
  const candidates = state.uncleared.slice(-limit);
  const effects = candidates.map((transaction) => effectOn(transaction, state.accountId)!);
  const half = Math.floor(candidates.length / 2);

  /** Every subset sum of one half, keeping the smallest subset for each sum. */
  const sums = (offset: number, count: number) => {
    const table = new Map<number, number>([[0, 0]]);
    for (let mask = 1; mask < 1 << count; mask++) {
      let total = 0;
      for (let bit = 0; bit < count; bit++) if (mask & (1 << bit)) total += effects[offset + bit];
      const known = table.get(total);
      if (known === undefined || popcount(mask) < popcount(known)) table.set(total, mask);
    }
    return table;
  };
  const left = sums(0, half);
  const right = sums(half, candidates.length - half);
  let best: { left: number; right: number; size: number } | null = null;
  for (const [total, mask] of left) {
    const other = right.get(state.difference - total);
    if (other === undefined) continue;
    const size = popcount(mask) + popcount(other);
    if (size > 0 && (best === null || size < best.size)) best = { left: mask, right: other, size };
  }
  if (best === null) return null;
  const chosen = best;
  return candidates.filter((_, index) =>
    index < half ? (chosen.left & (1 << index)) !== 0 : (chosen.right & (1 << (index - half))) !== 0,
  );
}

function popcount(value: number): number {
  let count = 0;
  for (let rest = value; rest !== 0; rest &= rest - 1) count++;
  return count;
}

export function reconcileError(ledger: Ledger, accountId: string, statementDate: DayKey, statementBalance: Money): string | null {
  if (!ledger.accounts.some((account) => account.id === accountId)) return 'Choose an account.';
  if (!isDayKey(statementDate)) return 'Enter the statement date as YYYY-MM-DD.';
  if (!Number.isSafeInteger(statementBalance) || Math.abs(statementBalance) > MAX_AMOUNT) return 'That balance is too large.';
  const last = ledger.reconciliations
    .filter((item) => item.accountId === accountId)
    .reduce<DayKey | null>((latest, item) => (latest === null || item.date > latest ? item.date : latest), null);
  if (last !== null && statementDate < last) return `The account was already reconciled up to ${last}.`;
  return null;
}

export interface FinishOptions {
  id: string;
  /** When the balances still differ: add a transaction in this category for the difference. */
  adjustment?: { id: string; categoryId: string };
}

/**
 * Marks every cleared transaction up to the statement date reconciled and
 * records the check. Refuses while the balances differ, unless an adjustment
 * transaction is to be added for the difference.
 */
export function finishReconciliation(ledger: Ledger, accountId: string, statementDate: DayKey, statementBalance: Money, options: FinishOptions): Ledger {
  const error = reconcileError(ledger, accountId, statementDate, statementBalance);
  if (error !== null) throw new Error(error);
  const state = reconcileState(ledger, accountId, statementDate, statementBalance);
  let next = ledger;
  let adjustmentId: string | undefined;
  if (state.difference !== 0) {
    if (options.adjustment === undefined) throw new Error('The cleared balance does not match the statement yet.');
    const adjustment: Transaction = {
      id: options.adjustment.id,
      kind: state.difference > 0 ? 'income' : 'expense',
      date: statementDate,
      amount: Math.abs(state.difference),
      accountId,
      categoryId: options.adjustment.categoryId,
      payee: 'Reconciliation adjustment',
      note: '',
      status: 'cleared',
    };
    const adjustmentError = templateError(ledger, adjustment, { ignoreClosed: [accountId] });
    if (adjustmentError !== null) throw new Error(adjustmentError);
    next = { ...next, transactions: [...next.transactions, adjustment] };
    adjustmentId = adjustment.id;
  }
  const clearedIds = new Set([...state.cleared.map((transaction) => transaction.id), ...(adjustmentId ? [adjustmentId] : [])]);
  const transactions = next.transactions.map((transaction) =>
    clearedIds.has(transaction.id) && transaction.status === 'cleared' ? { ...transaction, status: 'reconciled' as const } : transaction,
  );
  const record: Reconciliation = { id: options.id, accountId, date: statementDate, balance: statementBalance, count: clearedIds.size };
  if (adjustmentId !== undefined) record.adjustmentId = adjustmentId;
  return { ...next, transactions, reconciliations: [...next.reconciliations, record] };
}

/** The most recent reconciliation of an account, if any. */
export function lastReconciliation(ledger: Ledger, accountId: string): Reconciliation | undefined {
  return ledger.reconciliations
    .filter((item) => item.accountId === accountId)
    .reduce<Reconciliation | undefined>((latest, item) => (latest === undefined || item.date > latest.date ? item : latest), undefined);
}

/**
 * Whether an edit changes what a reconciled transaction did to its account. Such
 * edits are allowed but put the transaction back to cleared, so the next
 * reconciliation checks it again.
 */
export function changesReconciled(before: Transaction, after: Omit<Transaction, 'id'>): boolean {
  if (before.status !== 'reconciled') return false;
  return (
    before.amount !== after.amount ||
    before.date !== after.date ||
    before.kind !== after.kind ||
    before.accountId !== after.accountId ||
    before.toAccountId !== after.toAccountId ||
    before.toAmount !== after.toAmount
  );
}
