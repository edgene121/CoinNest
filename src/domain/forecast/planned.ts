/**
 * One-off items expected later and the balance each account should stay above.
 * Both only feed the forecast; nothing here changes balances until a planned
 * item is recorded as a real transaction.
 */
import { DayKey, isDayKey } from '../date';
import { addTransaction } from '../ledger';
import { MAX_AMOUNT, Money } from '../money';
import { Account, Ledger, PlannedItem } from '../model';
import { MAX_NOTE, groupOf } from '../transactions';

export type PlannedDraft = Omit<PlannedItem, 'id'>;

export function plannedError(ledger: Ledger, draft: PlannedDraft): string | null {
  if (!isDayKey(draft.date)) return 'Enter the date as YYYY-MM-DD.';
  if (!Number.isSafeInteger(draft.amount) || draft.amount <= 0) return 'The amount must be more than zero.';
  if (draft.amount > MAX_AMOUNT) return 'That amount is too large.';
  const account = ledger.accounts.find((item) => item.id === draft.accountId);
  if (account === undefined || account.closed) return 'Choose an open account.';
  if (draft.note.length > MAX_NOTE) return `Keep the note under ${MAX_NOTE} characters.`;
  if (draft.categoryId !== undefined) {
    if (draft.kind !== 'expense') return 'Only planned spending comes out of an envelope.';
    const category = ledger.categories.find((item) => item.id === draft.categoryId);
    if (category === undefined || groupOf(ledger.groups, category)?.kind !== 'expense') return 'Choose a spending category.';
  }
  return null;
}

function checked(ledger: Ledger, draft: PlannedDraft): PlannedDraft {
  const error = plannedError(ledger, draft);
  if (error !== null) throw new Error(error);
  const { categoryId, ...rest } = draft;
  const item: PlannedDraft = { ...rest, note: draft.note.trim() };
  if (categoryId !== undefined) item.categoryId = categoryId;
  return item;
}

export function addPlanned(ledger: Ledger, draft: PlannedDraft, id: string): Ledger {
  return { ...ledger, planned: [...ledger.planned, { id, ...checked(ledger, draft) }] };
}

export function editPlanned(ledger: Ledger, id: string, draft: PlannedDraft): Ledger {
  const item = checked(ledger, draft);
  return { ...ledger, planned: ledger.planned.map((existing) => (existing.id === id ? { id, ...item } : existing)) };
}

export function deletePlanned(ledger: Ledger, id: string): Ledger {
  return { ...ledger, planned: ledger.planned.filter((item) => item.id !== id) };
}

/**
 * Turns a planned item into a transaction once it happens. Income needs a
 * category, so the caller chooses one; spending defaults to the item's envelope.
 */
export function recordPlanned(ledger: Ledger, id: string, transactionId: string, date: DayKey, categoryId?: string): Ledger {
  const item = ledger.planned.find((planned) => planned.id === id);
  if (item === undefined) throw new Error('That planned item no longer exists.');
  const recorded = addTransaction(
    ledger,
    {
      kind: item.kind,
      date,
      amount: item.amount,
      accountId: item.accountId,
      categoryId: categoryId ?? item.categoryId,
      payee: item.note,
      note: '',
    },
    transactionId,
  );
  return deletePlanned(recorded, id);
}

/** Planned items dated on or before `today`: they have either happened or need a new date. */
export function overduePlanned(ledger: Ledger, today: DayKey): PlannedItem[] {
  return ledger.planned.filter((item) => item.date <= today).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

/** The balance an account should stay above, or null when it has no warning. */
export function thresholdFor(ledger: Pick<Ledger, 'forecast'>, account: Account): Money | null {
  const set = ledger.forecast.thresholds[account.id];
  if (set !== undefined) return set;
  return account.kind === 'card' || account.kind === 'loan' ? null : 0;
}

/** Sets an account's warning level; null goes back to the default for its kind. */
export function setThreshold(ledger: Ledger, accountId: string, amount: Money | null): Ledger {
  if (!ledger.accounts.some((account) => account.id === accountId)) throw new Error('Choose an account.');
  if (amount !== null && (!Number.isSafeInteger(amount) || Math.abs(amount) > MAX_AMOUNT)) throw new Error('That amount is too large.');
  const { [accountId]: _old, ...rest } = ledger.forecast.thresholds;
  return { ...ledger, forecast: { ...ledger.forecast, thresholds: amount === null ? rest : { ...rest, [accountId]: amount } } };
}

export function setBudgetSpending(ledger: Ledger, on: boolean): Ledger {
  return { ...ledger, forecast: { ...ledger.forecast, budgetSpending: on } };
}
