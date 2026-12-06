/**
 * Envelope budgeting. Each spending category is an envelope:
 *
 *   available = carried from last month + assigned this month + activity this month
 *
 * where activity is refunds minus spending. Income (money in an income category)
 * and opening balances go to "to be assigned", from which envelopes are filled:
 *
 *   to be assigned (month M) = income through M − everything assigned, in any month
 *                              − overspending absorbed before M (reset rule only)
 *
 * Money assigned in a later month is already spoken for, so it is subtracted too.
 * With the carry rule, a negative envelope stays negative into the next month;
 * with the reset rule it restarts at zero and next month's "to be assigned" pays.
 * Either way, once every transaction is in the past, the sum of all account
 * balances equals to be assigned + every envelope + money assigned to future months.
 *
 * Accounts in other currencies count at the rate on each transaction's date.
 */
import { baseView } from './currency/convert';
import { MonthKey, addMonths, monthOf, monthRange } from './date';
import { Money, isMoney } from './money';
import { Category, Ledger } from './model';
import { groupOf, isIncomeCategory } from './transactions';

export interface Envelope {
  categoryId: string;
  /** Available at the end of last month that moved into this one. */
  carried: Money;
  assigned: Money;
  /** Refunds minus spending. Negative when money was spent. */
  activity: Money;
  available: Money;
}

export interface BudgetMonth {
  month: MonthKey;
  envelopes: Envelope[];
  /** Income and opening balances dated this month. */
  income: Money;
  toBeAssigned: Money;
  /** Assigned in months after this one, already taken out of `toBeAssigned`. */
  assignedLater: Money;
  /** Last month's overspending taken out of `toBeAssigned` under the reset rule. */
  overspentLastMonth: Money;
  totals: { carried: Money; assigned: Money; activity: Money; available: Money };
}

const add = (map: Map<string, Money>, key: string, amount: Money) => map.set(key, (map.get(key) ?? 0) + amount);

export function expenseCategories(ledger: Pick<Ledger, 'groups' | 'categories'>): Category[] {
  return ledger.categories.filter((category) => groupOf(ledger.groups, category)?.kind === 'expense');
}

/** Income and envelope activity, month by month. */
function flows(ledger: Ledger) {
  const income = new Map<MonthKey, Money>();
  const activity = new Map<MonthKey, Map<string, Money>>();
  for (const account of ledger.accounts) add(income, monthOf(account.openedOn), account.openingBalance);
  for (const transaction of ledger.transactions) {
    if (transaction.kind === 'transfer' || transaction.categoryId === undefined) continue;
    const month = monthOf(transaction.date);
    if (transaction.kind === 'income' && isIncomeCategory(ledger, transaction.categoryId)) {
      add(income, month, transaction.amount);
      continue;
    }
    let row = activity.get(month);
    if (row === undefined) activity.set(month, (row = new Map()));
    add(row, transaction.categoryId, transaction.kind === 'income' ? transaction.amount : -transaction.amount);
  }
  return { income, activity };
}

/** The first month anything happened in, or `fallback` if nothing has. */
export function firstActiveMonth(ledger: Ledger, fallback: MonthKey): MonthKey {
  const months = [
    ...ledger.accounts.map((account) => monthOf(account.openedOn)),
    ...ledger.transactions.map((transaction) => monthOf(transaction.date)),
    ...Object.keys(ledger.assignments),
  ];
  return months.reduce((first, month) => (month < first ? month : first), fallback);
}

export function computeBudget(original: Ledger, month: MonthKey): BudgetMonth {
  const ledger = baseView(original).ledger;
  const categories = expenseCategories(ledger);
  const { income, activity } = flows(ledger);
  const reset = ledger.settings.overspend === 'reset';

  let assignedLater = 0;
  for (const [key, row] of Object.entries(ledger.assignments)) {
    if (key > month) for (const amount of Object.values(row)) assignedLater += amount;
  }

  let available = new Map<string, Money>();
  let envelopes: Envelope[] = [];
  let pool = 0;
  let overspentLastMonth = 0;
  for (const current of monthRange(firstActiveMonth(ledger, month), month)) {
    // Overspending left at the end of last month comes out of this month's pool.
    overspentLastMonth = 0;
    const next = new Map<string, Money>();
    envelopes = categories.map(({ id }) => {
      let carried = available.get(id) ?? 0;
      if (reset && carried < 0) {
        overspentLastMonth -= carried;
        carried = 0;
      }
      const assigned = ledger.assignments[current]?.[id] ?? 0;
      const spent = activity.get(current)?.get(id) ?? 0;
      const envelope = { categoryId: id, carried, assigned, activity: spent, available: carried + assigned + spent };
      next.set(id, envelope.available);
      return envelope;
    });
    pool += (income.get(current) ?? 0) - overspentLastMonth;
    for (const amount of Object.values(ledger.assignments[current] ?? {})) pool -= amount;
    available = next;
  }

  const total = (pick: (envelope: Envelope) => Money) => envelopes.reduce((sum, envelope) => sum + pick(envelope), 0);
  return {
    month,
    envelopes,
    income: income.get(month) ?? 0,
    toBeAssigned: pool - assignedLater,
    assignedLater,
    overspentLastMonth,
    totals: {
      carried: total((envelope) => envelope.carried),
      assigned: total((envelope) => envelope.assigned),
      activity: total((envelope) => envelope.activity),
      available: total((envelope) => envelope.available),
    },
  };
}

/** Sets the amount assigned to one envelope for one month. Zero clears it. */
export function setAssignment(ledger: Ledger, month: MonthKey, categoryId: string, amount: Money): Ledger {
  if (!isMoney(amount)) throw new Error('Assignments must be whole minor units.');
  if (!expenseCategories(ledger).some((category) => category.id === categoryId)) {
    throw new Error(`Not a spending category: ${categoryId}`);
  }
  const row = { ...ledger.assignments[month] };
  if ((row[categoryId] ?? 0) === amount) return ledger;
  if (amount === 0) delete row[categoryId];
  else row[categoryId] = amount;
  const assignments = { ...ledger.assignments };
  if (Object.keys(row).length === 0) delete assignments[month];
  else assignments[month] = row;
  return { ...ledger, assignments };
}

/** Moves `amount` from one envelope to another within a month by changing both assignments. */
export function moveBetween(ledger: Ledger, month: MonthKey, fromId: string, toId: string, amount: Money): Ledger {
  if (fromId === toId || amount === 0) return ledger;
  const assigned = (id: string) => ledger.assignments[month]?.[id] ?? 0;
  const moved = setAssignment(ledger, month, fromId, assigned(fromId) - amount);
  return setAssignment(moved, month, toId, assigned(toId) + amount);
}

/** Copies last month's assignments into `month` for every envelope that has none yet. */
export function repeatLastMonth(ledger: Ledger, month: MonthKey): Ledger {
  const previous = ledger.assignments[addMonths(month, -1)] ?? {};
  return Object.entries(previous).reduce(
    (result, [categoryId, amount]) =>
      (result.assignments[month]?.[categoryId] ?? 0) === 0 ? setAssignment(result, month, categoryId, amount) : result,
    ledger,
  );
}

/** Raises the assignment of every overspent envelope just enough to bring it back to zero. */
export function coverOverspending(ledger: Ledger, month: MonthKey): Ledger {
  return computeBudget(ledger, month).envelopes.reduce(
    (result, envelope) =>
      envelope.available < 0
        ? setAssignment(result, month, envelope.categoryId, envelope.assigned - envelope.available)
        : result,
    ledger,
  );
}
