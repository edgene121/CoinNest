/**
 * Recurring transactions. Occurrence n of a rule is computed directly from the
 * start date, never from occurrence n − 1, so a monthly rule on the 31st falls on
 * Feb 28 and then goes back to Mar 31 instead of drifting to the 28th for good.
 */
import {
  DayKey,
  addDays,
  clampedDay,
  dayParts,
  daysBetween,
  formatDay,
  isDayKey,
  monthName,
} from './date';
import { Frequency, Ledger, RecurringRule, Transaction, TransactionTemplate } from './model';
import { templateError } from './transactions';

/** At most this many transactions are created in one go, so a long-forgotten rule cannot flood the ledger. */
export const MAX_GENERATED = 500;

function ordinal(day: number): string {
  const tens = day % 100;
  if (tens >= 11 && tens <= 13) return `${day}th`;
  return `${day}${['th', 'st', 'nd', 'rd'][day % 10] ?? 'th'}`;
}

/** The month, counted from year 0, holding a rule's first monthly occurrence. */
function firstMonthIndex(start: DayKey, day: number): number {
  const parts = dayParts(start);
  const index = parts.year * 12 + parts.month - 1;
  // If this month's occurrence is already before the start, the first one is next month.
  return clampedDay(parts.year, parts.month, day) < start ? index + 1 : index;
}

/** The date of occurrence `n` (counting from 0) of a rule starting on `start`. */
export function occurrence(frequency: Frequency, start: DayKey, n: number): DayKey {
  switch (frequency.kind) {
    case 'weekly':
      return addDays(start, 7 * frequency.every * n);
    case 'monthly': {
      const index = firstMonthIndex(start, frequency.day) + frequency.every * n;
      return clampedDay(Math.floor(index / 12), (index % 12) + 1, frequency.day);
    }
    case 'yearly': {
      const { year } = dayParts(start);
      const first = clampedDay(year, frequency.month, frequency.day) < start ? year + 1 : year;
      return clampedDay(first + n, frequency.month, frequency.day);
    }
  }
}

/** The index of the first occurrence falling strictly after `day`. */
export function firstIndexAfter(frequency: Frequency, start: DayKey, day: DayKey): number {
  if (day < start) return 0;
  // Jump close using the shortest possible gap between occurrences, then step.
  const gapDays = frequency.kind === 'weekly' ? 7 * frequency.every : frequency.kind === 'monthly' ? 28 * frequency.every : 365;
  let n = Math.max(0, Math.floor(daysBetween(start, day) / gapDays) - 1);
  while (n > 0 && occurrence(frequency, start, n - 1) > day) n--;
  while (occurrence(frequency, start, n) <= day) n++;
  return n;
}

/** Occurrences from `from` through `to`, inclusive, respecting the rule's start and end. */
export function occurrencesBetween(rule: Pick<RecurringRule, 'frequency' | 'start' | 'end'>, from: DayKey, to: DayKey, limit = MAX_GENERATED): DayKey[] {
  const last = rule.end !== undefined && rule.end < to ? rule.end : to;
  const result: DayKey[] = [];
  for (let n = firstIndexAfter(rule.frequency, rule.start, addDays(from, -1)); result.length < limit; n++) {
    const date = occurrence(rule.frequency, rule.start, n);
    if (date > last) break;
    result.push(date);
  }
  return result;
}

/** The next date a rule will create a transaction on, or null once it has ended. */
export function nextDue(rule: RecurringRule): DayKey | null {
  const n = rule.lastGenerated === undefined ? 0 : firstIndexAfter(rule.frequency, rule.start, rule.lastGenerated);
  const date = occurrence(rule.frequency, rule.start, n);
  return rule.end !== undefined && date > rule.end ? null : date;
}

export function describeFrequency(frequency: Frequency): string {
  switch (frequency.kind) {
    case 'weekly':
      return frequency.every === 1 ? 'Every week' : `Every ${frequency.every} weeks`;
    case 'monthly': {
      const when = frequency.day >= 31 ? 'the last day' : `the ${ordinal(frequency.day)}`;
      return frequency.every === 1 ? `Monthly on ${when}` : `Every ${frequency.every} months on ${when}`;
    }
    case 'yearly':
      return `Yearly on ${monthName(frequency.month)} ${frequency.day}`;
  }
}

export function frequencyError(frequency: Frequency): string | null {
  const whole = (value: number, min: number, max: number) => Number.isInteger(value) && value >= min && value <= max;
  switch (frequency.kind) {
    case 'weekly':
      return whole(frequency.every, 1, 52) ? null : 'Repeat every 1 to 52 weeks.';
    case 'monthly':
      if (!whole(frequency.every, 1, 12)) return 'Repeat every 1 to 12 months.';
      return whole(frequency.day, 1, 31) ? null : 'Pick a day from 1 to 31.';
    case 'yearly':
      if (!whole(frequency.month, 1, 12)) return 'Pick a month.';
      // February 29 is allowed: it falls on the 28th in common years.
      return whole(frequency.day, 1, frequency.month === 2 ? 29 : clampedDayCount(frequency.month))
        ? null
        : `${monthName(frequency.month)} has no day ${frequency.day}.`;
  }
}

function clampedDayCount(month: number): number {
  return [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
}

export interface RecurringDraft {
  template: TransactionTemplate;
  frequency: Frequency;
  start: DayKey;
  end?: DayKey;
}

export function recurringError(ledger: Ledger, draft: RecurringDraft): string | null {
  if (!isDayKey(draft.start)) return 'Enter the start date as YYYY-MM-DD.';
  if (draft.end !== undefined) {
    if (!isDayKey(draft.end)) return 'Enter the end date as YYYY-MM-DD.';
    if (draft.end < draft.start) return 'The end date is before the start date.';
  }
  return frequencyError(draft.frequency) ?? templateError(ledger, draft.template);
}

/** The id given to the transaction a rule creates on `date`. Fixed, so generating twice cannot duplicate. */
export const generatedId = (ruleId: string, date: DayKey) => `${ruleId}@${date}`;

/**
 * Turns every occurrence due on or before `today` into a transaction. Rules whose
 * template no longer works (an account was closed, a category deleted) are skipped
 * and left as they were, so nothing is created behind the user's back.
 */
export function generateDue(ledger: Ledger, today: DayKey): { ledger: Ledger; created: Transaction[] } {
  const created: Transaction[] = [];
  const existing = new Set(ledger.transactions.map((transaction) => transaction.id));
  const recurring = ledger.recurring.map((rule) => {
    if (templateError(ledger, rule.template) !== null) return rule;
    const from = rule.lastGenerated === undefined ? rule.start : addDays(rule.lastGenerated, 1);
    const dates = occurrencesBetween(rule, from, today, MAX_GENERATED - created.length);
    if (dates.length === 0) return rule;
    for (const date of dates) {
      const id = generatedId(rule.id, date);
      if (!existing.has(id)) created.push({ ...rule.template, id, date, recurringId: rule.id });
    }
    return { ...rule, lastGenerated: dates[dates.length - 1] };
  });
  if (created.length === 0 && recurring.every((rule, index) => rule === ledger.recurring[index])) {
    return { ledger, created };
  }
  return { ledger: { ...ledger, recurring, transactions: [...ledger.transactions, ...created] }, created };
}

/** Upcoming occurrences of every rule over the next `days` days, soonest first. */
export function upcoming(ledger: Ledger, today: DayKey, days = 30): { rule: RecurringRule; date: DayKey }[] {
  return ledger.recurring
    .flatMap((rule) => {
      const after = rule.lastGenerated !== undefined && rule.lastGenerated > today ? rule.lastGenerated : today;
      return occurrencesBetween(rule, addDays(after, 1), addDays(today, days), 10).map((date) => ({ rule, date }));
    })
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

/** A short line such as "Next: Mon, Jan 5, 2027" or "Ended". */
export function describeNext(rule: RecurringRule): string {
  const next = nextDue(rule);
  return next === null ? 'Ended' : `Next: ${formatDay(next)}`;
}
