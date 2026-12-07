/**
 * Shared costs and IOUs. Each entry has one payer and a share for every
 * participant; the payer is owed what the others' shares add up to. Balances
 * are derived from the entries, never stored.
 *
 * Two views are offered:
 * - with me: what each person and I owe each other, counting only entries
 *   where one of us paid and the other had a share;
 * - settle up: everyone's net position within a group, and the fewest
 *   payments that would square it.
 */
import { DayKey, isDayKey } from './date';
import { MAX_AMOUNT, Money, allocate } from './money';
import { Ledger, Person, Share, SharedEntry } from './model';
import { MAX_NOTE, MAX_TEXT } from './transactions';

/** The participant id that stands for the user. */
export const ME = 'me';
export const MAX_PARTICIPANTS = 30;

// ---------------------------------------------------------------- people

export function personError(ledger: Ledger, name: string, id?: string): string | null {
  const trimmed = name.trim();
  if (trimmed === '') return 'Give the person a name.';
  if (trimmed.length > MAX_TEXT) return `Keep the name under ${MAX_TEXT} characters.`;
  if (trimmed.toLowerCase() === 'me' || trimmed.toLowerCase() === 'you') return 'That name stands for you; choose another.';
  const lower = trimmed.toLowerCase();
  if (ledger.people.some((person) => person.id !== id && person.name.toLowerCase() === lower)) return 'Someone already has that name.';
  return null;
}

function fail(error: string | null): void {
  if (error !== null) throw new Error(error);
}

export function addPerson(ledger: Ledger, name: string, id: string): Ledger {
  fail(personError(ledger, name));
  if (id === ME) throw new Error('That id is reserved.');
  const person: Person = { id, name: name.trim(), archived: false };
  return { ...ledger, people: [...ledger.people, person] };
}

export function renamePerson(ledger: Ledger, id: string, name: string): Ledger {
  fail(personError(ledger, name, id));
  return { ...ledger, people: ledger.people.map((person) => (person.id === id ? { ...person, name: name.trim() } : person)) };
}

export function setPersonArchived(ledger: Ledger, id: string, archived: boolean): Ledger {
  if (archived && pairwiseWithMe(ledger).get(id)) throw new Error('Settle up before archiving.');
  return { ...ledger, people: ledger.people.map((person) => (person.id === id ? { ...person, archived } : person)) };
}

export function deletePersonError(ledger: Ledger, id: string): string | null {
  return ledger.shared.some((entry) => participants(entry).includes(id)) ? 'This person has shared costs. Archive them instead.' : null;
}

export function deletePerson(ledger: Ledger, id: string): Ledger {
  fail(deletePersonError(ledger, id));
  return { ...ledger, people: ledger.people.filter((person) => person.id !== id) };
}

export function personName(ledger: Pick<Ledger, 'people'>, id: string): string {
  if (id === ME) return 'You';
  return ledger.people.find((person) => person.id === id)?.name ?? '?';
}

// ---------------------------------------------------------------- dividing a cost

/** Splits `total` evenly, the leftover minor units going to the first participants. */
export function splitEqually(total: Money, people: readonly string[]): Share[] {
  const parts = allocate(total, people.map(() => 1));
  return people.map((personId, index) => ({ personId, amount: parts[index] }));
}

/** Splits `total` in proportion to whole-number weights, such as nights stayed or 2:1. */
export function splitByWeights(total: Money, weights: readonly { personId: string; weight: number }[]): Share[] {
  if (weights.some((item) => !Number.isInteger(item.weight) || item.weight < 0)) throw new Error('Weights must be whole numbers.');
  const parts = allocate(total, weights.map((item) => item.weight));
  return weights.map((item, index) => ({ personId: item.personId, amount: parts[index] })).filter((share) => share.amount > 0);
}

/**
 * Exact amounts for some participants; whatever is left is split evenly
 * between the rest. Returns an error when the exact amounts exceed the total.
 */
export function splitWithFixed(
  total: Money,
  fixed: readonly Share[],
  rest: readonly string[],
): { ok: true; shares: Share[] } | { ok: false; error: string } {
  const fixedTotal = fixed.reduce((sum, share) => sum + share.amount, 0);
  if (fixedTotal > total) return { ok: false, error: 'The amounts entered add up to more than the total.' };
  if (rest.length === 0 && fixedTotal !== total) return { ok: false, error: 'The amounts entered must add up to the total.' };
  const shares = [...fixed.filter((share) => share.amount > 0), ...splitEqually(total - fixedTotal, rest)];
  return { ok: true, shares: shares.filter((share) => share.amount > 0) };
}

// ---------------------------------------------------------------- entries

export type SharedDraft = Omit<SharedEntry, 'id'>;

export function participants(entry: Pick<SharedEntry, 'paidBy' | 'shares'>): string[] {
  return [...new Set([entry.paidBy, ...entry.shares.map((share) => share.personId)])];
}

export function sharedError(ledger: Ledger, draft: SharedDraft): string | null {
  if (!isDayKey(draft.date)) return 'Enter the date as YYYY-MM-DD.';
  if (draft.kind === 'expense' && draft.description.trim() === '') return 'Say what it was for.';
  if (draft.description.length > MAX_NOTE) return `Keep the description under ${MAX_NOTE} characters.`;
  if (draft.group !== undefined && draft.group.trim().length > MAX_TEXT) return `Keep the group under ${MAX_TEXT} characters.`;
  if (!Number.isSafeInteger(draft.amount) || draft.amount <= 0) return 'The amount must be more than zero.';
  if (draft.amount > MAX_AMOUNT) return 'That amount is too large.';
  const known = (id: string) => id === ME || ledger.people.some((person) => person.id === id);
  if (!known(draft.paidBy)) return 'Choose who paid.';
  if (draft.shares.length === 0) return 'Choose who shares the cost.';
  if (draft.shares.length > MAX_PARTICIPANTS) return `Share between at most ${MAX_PARTICIPANTS} people.`;
  if (draft.shares.some((share) => !known(share.personId))) return 'Someone sharing the cost is missing.';
  if (new Set(draft.shares.map((share) => share.personId)).size !== draft.shares.length) return 'Each person can have only one share.';
  if (draft.shares.some((share) => !Number.isSafeInteger(share.amount) || share.amount <= 0)) return 'Every share must be more than zero.';
  if (draft.shares.reduce((sum, share) => sum + share.amount, 0) !== draft.amount) return 'The shares must add up to the amount.';
  if (draft.shares.every((share) => share.personId === draft.paidBy)) {
    return draft.kind === 'settlement' ? 'Someone cannot pay themselves back.' : 'Add someone else to share it with.';
  }
  if (draft.kind === 'settlement' && draft.shares.length !== 1) return 'A payment back goes to one person.';
  return null;
}

function clean(draft: SharedDraft): SharedDraft {
  const entry: SharedDraft = {
    kind: draft.kind,
    date: draft.date,
    description: draft.description.trim(),
    paidBy: draft.paidBy,
    amount: draft.amount,
    shares: draft.shares.map((share) => ({ personId: share.personId, amount: share.amount })),
  };
  const group = draft.group?.trim();
  if (group !== undefined && group !== '') entry.group = group;
  return entry;
}

export function addShared(ledger: Ledger, draft: SharedDraft, id: string): Ledger {
  fail(sharedError(ledger, draft));
  return { ...ledger, shared: [...ledger.shared, { id, ...clean(draft) }] };
}

export function editShared(ledger: Ledger, id: string, draft: SharedDraft): Ledger {
  fail(sharedError(ledger, draft));
  return { ...ledger, shared: ledger.shared.map((entry) => (entry.id === id ? { id, ...clean(draft) } : entry)) };
}

export function deleteShared(ledger: Ledger, id: string): Ledger {
  return { ...ledger, shared: ledger.shared.filter((entry) => entry.id !== id) };
}

/** Records `from` paying `to` back. */
export function recordSettlement(ledger: Ledger, from: string, to: string, amount: Money, date: DayKey, id: string, group?: string): Ledger {
  return addShared(ledger, { kind: 'settlement', date, description: '', paidBy: from, amount, shares: [{ personId: to, amount }], group }, id);
}

// ---------------------------------------------------------------- balances

/**
 * What each person and the user owe each other: positive when the person owes
 * the user. Only entries between the two count; a cost a third person paid
 * is between them and that person.
 */
export function pairwiseWithMe(ledger: Pick<Ledger, 'shared'>, group?: string): Map<string, Money> {
  const result = new Map<string, Money>();
  const add = (id: string, amount: Money) => result.set(id, (result.get(id) ?? 0) + amount);
  for (const entry of ledger.shared) {
    if (group !== undefined && entry.group !== group) continue;
    for (const share of entry.shares) {
      if (entry.paidBy === ME && share.personId !== ME) add(share.personId, share.amount);
      if (entry.paidBy !== ME && share.personId === ME) add(entry.paidBy, -share.amount);
    }
  }
  for (const [id, amount] of result) if (amount === 0) result.delete(id);
  return result;
}

/** Everyone's net position: what they paid minus their shares. Positive means they are owed. The positions add up to zero. */
export function netPositions(ledger: Pick<Ledger, 'shared'>, group?: string): Map<string, Money> {
  const result = new Map<string, Money>();
  const add = (id: string, amount: Money) => result.set(id, (result.get(id) ?? 0) + amount);
  for (const entry of ledger.shared) {
    if (group !== undefined && entry.group !== group) continue;
    add(entry.paidBy, entry.amount);
    for (const share of entry.shares) add(share.personId, -share.amount);
  }
  for (const [id, amount] of result) if (amount === 0) result.delete(id);
  return result;
}

export interface Payment {
  from: string;
  to: string;
  amount: Money;
}

/**
 * Payments that square the positions: the largest debtor pays the largest
 * creditor, repeatedly. Uses at most one payment fewer than the people
 * involved, and ties are broken by id so the result is stable.
 */
export function settleUp(positions: ReadonlyMap<string, Money>): Payment[] {
  const debtors = [...positions].filter(([, amount]) => amount < 0).map(([id, amount]) => ({ id, left: -amount }));
  const creditors = [...positions].filter(([, amount]) => amount > 0).map(([id, amount]) => ({ id, left: amount }));
  const order = (a: { id: string; left: Money }, b: { id: string; left: Money }) => b.left - a.left || a.id.localeCompare(b.id);
  const payments: Payment[] = [];
  while (debtors.length > 0 && creditors.length > 0) {
    debtors.sort(order);
    creditors.sort(order);
    const debtor = debtors[0];
    const creditor = creditors[0];
    const amount = Math.min(debtor.left, creditor.left);
    payments.push({ from: debtor.id, to: creditor.id, amount });
    debtor.left -= amount;
    creditor.left -= amount;
    if (debtor.left === 0) debtors.shift();
    if (creditor.left === 0) creditors.shift();
  }
  return payments;
}

/** Group names in use, most recent first. */
export function sharedGroups(ledger: Pick<Ledger, 'shared'>): string[] {
  const latest = new Map<string, DayKey>();
  for (const entry of ledger.shared) {
    if (entry.group === undefined) continue;
    const seen = latest.get(entry.group);
    if (seen === undefined || entry.date > seen) latest.set(entry.group, entry.date);
  }
  return [...latest].sort((a, b) => (a[1] === b[1] ? a[0].localeCompare(b[0]) : a[1] < b[1] ? 1 : -1)).map(([group]) => group);
}

export interface PersonActivity {
  entry: SharedEntry;
  /** How the entry changed what this person and the user owe each other; positive means they owe the user more. */
  effect: Money;
}

/** Entries between one person and the user, newest first, with the effect of each. */
export function activityWith(ledger: Pick<Ledger, 'shared'>, personId: string): PersonActivity[] {
  const rows: PersonActivity[] = [];
  for (const entry of ledger.shared) {
    let effect = 0;
    for (const share of entry.shares) {
      if (entry.paidBy === ME && share.personId === personId) effect += share.amount;
      if (entry.paidBy === personId && share.personId === ME) effect -= share.amount;
    }
    if (effect !== 0) rows.push({ entry, effect });
  }
  return rows.sort((a, b) => (a.entry.date === b.entry.date ? 0 : a.entry.date < b.entry.date ? 1 : -1));
}

/** The user's own part of the costs in a period, by group: what the user's shares add up to. */
export function myShareTotal(ledger: Pick<Ledger, 'shared'>, from: DayKey, to: DayKey): Money {
  let total = 0;
  for (const entry of ledger.shared) {
    if (entry.kind !== 'expense' || entry.date < from || entry.date > to) continue;
    total += entry.shares.find((share) => share.personId === ME)?.amount ?? 0;
  }
  return total;
}
