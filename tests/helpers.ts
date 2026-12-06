import { DayKey } from '../src/domain/date';
import { EMPTY_LEDGER, Ledger, Transaction } from '../src/domain/model';
import { KeyValueStore } from '../src/storage/repository';

/**
 * A ledger with a bank account, a card and a savings account, all opened on
 * 2026-01-01. Every list is a fresh copy, so tests may push into them.
 */
export function makeLedger(options: Partial<Ledger> = {}): Ledger {
  const fresh = Object.fromEntries(
    Object.entries(EMPTY_LEDGER).map(([key, value]) => [key, Array.isArray(value) ? [...value] : value]),
  ) as unknown as Ledger;
  return {
    ...fresh,
    accounts: [
      { id: 'bank', name: 'Checking', kind: 'bank', openingBalance: 0, openedOn: '2026-01-01', closed: false },
      { id: 'card', name: 'Visa', kind: 'card', openingBalance: 0, openedOn: '2026-01-01', closed: false },
      { id: 'save', name: 'Savings', kind: 'savings', openingBalance: 0, openedOn: '2026-01-01', closed: false },
    ],
    ...options,
  };
}

let counter = 0;

export function expense(date: DayKey, amount: number, categoryId = 'c-groceries', accountId = 'bank'): Transaction {
  return { id: `t${++counter}`, kind: 'expense', date, amount, accountId, categoryId, payee: '', note: '' };
}

export function income(date: DayKey, amount: number, categoryId = 'c-salary', accountId = 'bank'): Transaction {
  return { id: `t${++counter}`, kind: 'income', date, amount, accountId, categoryId, payee: '', note: '' };
}

export function transfer(date: DayKey, amount: number, accountId: string, toAccountId: string): Transaction {
  return { id: `t${++counter}`, kind: 'transfer', date, amount, accountId, toAccountId, payee: '', note: '' };
}

export function memoryStore(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  const store: KeyValueStore = {
    getItem: async (key) => values.get(key) ?? null,
    setItem: async (key, value) => {
      values.set(key, value);
    },
  };
  return { store, values };
}

/** A small deterministic random source, so randomized tests are repeatable. */
export function seededRandom(seed: number) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return {
    next,
    int: (min: number, max: number) => min + Math.floor(next() * (max - min + 1)),
    pick: <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)],
  };
}
