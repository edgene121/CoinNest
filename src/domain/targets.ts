/**
 * Envelope targets and quick assigning. A target says what an envelope should
 * receive each month; the figures here say how much of that is still missing in
 * a given month, and quick-assign plans fill envelopes from "to be assigned"
 * by target, by last month's spending or by the average of recent months.
 */
import { BudgetMonth, Envelope, computeBudget, expenseCategories, firstActiveMonth, setAssignment } from './budget';
import { MonthKey, addMonths, formatMonth, isMonthKey, monthsBetween } from './date';
import { MAX_AMOUNT, Money, ceilDivide } from './money';
import { EnvelopeTarget, Ledger } from './model';
import { spendingByCategory } from './reports';
import { SUGGESTION_COVERAGE, coveringAmount } from './trends';

export const MAX_EVERY_MONTHS = 60;

export const TARGET_KINDS: readonly { kind: EnvelopeTarget['kind']; label: string }[] = [
  { kind: 'monthly', label: 'Each month' },
  { kind: 'refill', label: 'Top up to' },
  { kind: 'periodic', label: 'Bill every few months' },
];

export function targetError(ledger: Ledger, target: EnvelopeTarget): string | null {
  if (!expenseCategories(ledger).some((category) => category.id === target.categoryId)) return 'Choose a spending category.';
  if (!Number.isSafeInteger(target.amount) || target.amount <= 0) return 'The target must be more than zero.';
  if (target.amount > MAX_AMOUNT) return 'That target is too large.';
  if (target.kind === 'periodic') {
    if (!Number.isInteger(target.everyMonths) || target.everyMonths < 1 || target.everyMonths > MAX_EVERY_MONTHS) {
      return `The bill must repeat every 1 to ${MAX_EVERY_MONTHS} months.`;
    }
    if (!isMonthKey(target.dueMonth)) return 'Enter the month the bill is due as YYYY-MM.';
  }
  return null;
}

/** Sets or replaces the target of one envelope. */
export function setTarget(ledger: Ledger, target: EnvelopeTarget): Ledger {
  const error = targetError(ledger, target);
  if (error !== null) throw new Error(error);
  const clean: EnvelopeTarget =
    target.kind === 'periodic'
      ? { categoryId: target.categoryId, kind: 'periodic', amount: target.amount, everyMonths: target.everyMonths, dueMonth: target.dueMonth }
      : { categoryId: target.categoryId, kind: target.kind, amount: target.amount };
  const others = ledger.targets.filter((item) => item.categoryId !== target.categoryId);
  return { ...ledger, targets: [...others, clean] };
}

export function removeTarget(ledger: Ledger, categoryId: string): Ledger {
  if (!ledger.targets.some((item) => item.categoryId === categoryId)) return ledger;
  return { ...ledger, targets: ledger.targets.filter((item) => item.categoryId !== categoryId) };
}

/** The first due month of a periodic bill on or after `month`. */
export function nextDueMonth(target: Extract<EnvelopeTarget, { kind: 'periodic' }>, month: MonthKey): MonthKey {
  const behind = monthsBetween(target.dueMonth, month);
  if (behind <= 0) return target.dueMonth;
  const cycles = Math.ceil(behind / target.everyMonths);
  return addMonths(target.dueMonth, cycles * target.everyMonths);
}

export interface TargetStatus {
  target: EnvelopeTarget;
  /** What the target asks to be assigned this month in total. */
  wanted: Money;
  /** What is still missing after this month's assignment; zero when funded. */
  needed: Money;
  funded: boolean;
  /** For periodic bills: when the next one is due and how many months are left to save, this one included. */
  dueMonth?: MonthKey;
  monthsLeft?: number;
}

/**
 * Where an envelope's target stands in a month. Spending during the month
 * never raises what is needed, so paying a bill does not make its envelope
 * look underfunded again.
 */
export function targetStatus(target: EnvelopeTarget, envelope: Envelope, month: MonthKey): TargetStatus {
  const assigned = Math.max(0, envelope.assigned);
  const carried = Math.max(0, envelope.carried);
  let wanted: Money;
  const extra: Partial<TargetStatus> = {};
  switch (target.kind) {
    case 'monthly':
      wanted = target.amount;
      break;
    case 'refill':
      wanted = Math.max(0, target.amount - carried);
      break;
    case 'periodic': {
      const due = nextDueMonth(target, month);
      const monthsLeft = monthsBetween(month, due) + 1;
      wanted = ceilDivide(Math.max(0, target.amount - carried), monthsLeft);
      // Saving for one bill can be done in any order; never ask for more than the bill still needs.
      wanted = Math.min(wanted, Math.max(0, target.amount - carried));
      extra.dueMonth = due;
      extra.monthsLeft = monthsLeft;
      break;
    }
  }
  const needed = Math.max(0, wanted - assigned);
  return { target, wanted, needed, funded: needed === 0, ...extra };
}

/** Every target's status in the budget's month, in the order envelopes appear. */
export function targetStatuses(ledger: Ledger, budget: BudgetMonth): TargetStatus[] {
  const byCategory = new Map(ledger.targets.map((target) => [target.categoryId, target]));
  const result: TargetStatus[] = [];
  for (const envelope of orderedEnvelopes(ledger, budget)) {
    const target = byCategory.get(envelope.categoryId);
    if (target !== undefined) result.push(targetStatus(target, envelope, budget.month));
  }
  return result;
}

/** Envelopes in screen order: by group, then by category within the group. */
function orderedEnvelopes(ledger: Ledger, budget: BudgetMonth): Envelope[] {
  const groupIndex = new Map(ledger.groups.map((group, index) => [group.id, index]));
  const categoryIndex = new Map(ledger.categories.map((category, index) => [category.id, { index, group: category.groupId }]));
  return [...budget.envelopes].sort((a, b) => {
    const left = categoryIndex.get(a.categoryId)!;
    const right = categoryIndex.get(b.categoryId)!;
    return (groupIndex.get(left.group) ?? 0) - (groupIndex.get(right.group) ?? 0) || left.index - right.index;
  });
}

/** One line of a target, for the budget screen. */
export function describeTarget(target: EnvelopeTarget, format: (amount: Money) => string): string {
  switch (target.kind) {
    case 'monthly':
      return `${format(target.amount)} each month`;
    case 'refill':
      return `Top up to ${format(target.amount)}`;
    case 'periodic':
      return `${format(target.amount)} every ${target.everyMonths === 1 ? 'month' : `${target.everyMonths} months`}, next ${formatMonth(target.dueMonth)}`;
  }
}

// ---------------------------------------------------------------- quick assign

export type QuickAssignStrategy = 'targets' | 'last-month' | 'average' | 'typical';

export const QUICK_ASSIGN_STRATEGIES: readonly { value: QuickAssignStrategy; label: string }[] = [
  { value: 'targets', label: 'Underfunded targets' },
  { value: 'last-month', label: 'Spent last month' },
  { value: 'average', label: 'Average of 3 months' },
  { value: 'typical', label: 'Enough for 4 in 5 months' },
];

/** How many months before `month` each spending-based strategy looks at; never before the budget began. */
function historyMonths(ledger: Ledger, month: MonthKey, strategy: Exclude<QuickAssignStrategy, 'targets'>): number {
  if (strategy === 'last-month') return 1;
  if (strategy === 'average') return 3;
  return Math.max(0, Math.min(12, monthsBetween(firstActiveMonth(ledger, month), month)));
}

export interface QuickAssignLine {
  categoryId: string;
  /** What the strategy asks for, beyond what is already assigned. */
  wanted: Money;
  /** What the plan will add, which is less than `wanted` when money runs out. */
  amount: Money;
}

export interface QuickAssignPlan {
  strategy: QuickAssignStrategy;
  lines: QuickAssignLine[];
  wanted: Money;
  total: Money;
  /** True when "to be assigned" could not cover everything asked for. */
  short: boolean;
}

/** Net spending per envelope over the `count` months before `month`, oldest first. */
export function recentSpending(ledger: Ledger, month: MonthKey, count: number): Map<string, Money[]> {
  const result = new Map<string, Money[]>();
  for (let index = count; index >= 1; index--) {
    const spent = new Map(spendingByCategory(ledger, addMonths(month, -index)).map((row) => [row.categoryId, row.spent]));
    for (const category of expenseCategories(ledger)) {
      const list = result.get(category.id) ?? [];
      list.push(spent.get(category.id) ?? 0);
      result.set(category.id, list);
    }
  }
  return result;
}

/**
 * What each envelope would receive under a strategy. Envelopes are filled in
 * screen order while "to be assigned" lasts; when `limitToAvailable` is false
 * the full amounts are planned even if that overassigns.
 */
export function planQuickAssign(
  ledger: Ledger,
  month: MonthKey,
  strategy: QuickAssignStrategy,
  limitToAvailable = true,
): QuickAssignPlan {
  const budget = computeBudget(ledger, month);
  const wants: { categoryId: string; wanted: Money }[] = [];
  if (strategy === 'targets') {
    for (const status of targetStatuses(ledger, budget)) {
      if (status.needed > 0) wants.push({ categoryId: status.target.categoryId, wanted: status.needed });
    }
  } else {
    const history = recentSpending(ledger, month, historyMonths(ledger, month, strategy));
    const hidden = new Set(ledger.categories.filter((category) => category.hidden).map((category) => category.id));
    for (const envelope of orderedEnvelopes(ledger, budget)) {
      if (hidden.has(envelope.categoryId)) continue;
      const months = history.get(envelope.categoryId) ?? [];
      const basis =
        months.length === 0
          ? 0
          : strategy === 'typical'
            ? coveringAmount(months, SUGGESTION_COVERAGE).amount
            : ceilDivide(months.reduce((total, amount) => total + amount, 0), months.length);
      const wanted = Math.max(0, basis - Math.max(0, envelope.assigned));
      if (wanted > 0) wants.push({ categoryId: envelope.categoryId, wanted });
    }
  }
  let left = limitToAvailable ? Math.max(0, budget.toBeAssigned) : Infinity;
  const lines: QuickAssignLine[] = [];
  for (const want of wants) {
    const amount = Math.min(want.wanted, left);
    left -= amount;
    lines.push({ ...want, amount });
  }
  const wanted = wants.reduce((total, want) => total + want.wanted, 0);
  const total = lines.reduce((sum, line) => sum + line.amount, 0);
  return { strategy, lines, wanted, total, short: total < wanted };
}

/** Adds a plan's amounts to the month's assignments. */
export function applyQuickAssign(ledger: Ledger, month: MonthKey, plan: QuickAssignPlan): Ledger {
  return plan.lines.reduce((result, line) => {
    if (line.amount === 0) return result;
    const assigned = result.assignments[month]?.[line.categoryId] ?? 0;
    return setAssignment(result, month, line.categoryId, assigned + line.amount);
  }, ledger);
}

/** Totals for the budget screen: how much all targets still need this month. */
export function underfunded(ledger: Ledger, budget: BudgetMonth): { count: number; needed: Money } {
  const missing = targetStatuses(ledger, budget).filter((status) => status.needed > 0);
  return { count: missing.length, needed: missing.reduce((total, status) => total + status.needed, 0) };
}
