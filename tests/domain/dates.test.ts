import {
  addDays,
  addMonths,
  clampedDay,
  daysBetween,
  daysInMonth,
  formatDay,
  formatMonth,
  isDayKey,
  isLeapYear,
  isMonthKey,
  lastDayOf,
  localDayKey,
  monthRange,
  monthsBetween,
} from '../../src/domain/date';
import {
  describeFrequency,
  firstIndexAfter,
  frequencyError,
  generateDue,
  generatedId,
  nextDue,
  occurrence,
  occurrencesBetween,
  upcoming,
} from '../../src/domain/recurring';
import { Frequency, RecurringRule } from '../../src/domain/model';
import { makeLedger, seededRandom } from '../helpers';

describe('calendar', () => {
  it('knows leap years', () => {
    expect([2024, 2028, 2000, 2400].map(isLeapYear)).toEqual([true, true, true, true]);
    expect([2026, 1900, 2100, 2200].map(isLeapYear)).toEqual([false, false, false, false]);
    expect(daysInMonth(2028, 2)).toBe(29);
    expect(daysInMonth(2100, 2)).toBe(28);
    expect(daysInMonth(2026, 4)).toBe(30);
  });

  it('validates keys', () => {
    expect(isDayKey('2028-02-29')).toBe(true);
    expect(isDayKey('2026-02-29')).toBe(false);
    expect(isDayKey('2026-13-01')).toBe(false);
    expect(isDayKey('2026-1-01')).toBe(false);
    expect(isMonthKey('2026-12')).toBe(true);
    expect(isMonthKey('2026-00')).toBe(false);
    expect(isMonthKey('2026-12-01')).toBe(false);
  });

  it('does day and month arithmetic across year ends', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2028-03-01', -1)).toBe('2028-02-29');
    expect(daysBetween('2026-01-01', '2027-01-01')).toBe(365);
    expect(addMonths('2026-11', 3)).toBe('2027-02');
    expect(addMonths('2026-01', -1)).toBe('2025-12');
    expect(addMonths('2026-01', -25)).toBe('2023-12');
    expect(monthsBetween('2025-11', '2026-02')).toBe(3);
    expect(monthRange('2026-11', '2027-01')).toEqual(['2026-11', '2026-12', '2027-01']);
    expect(monthRange('2026-11', '2026-10')).toEqual([]);
  });

  it('clamps days to the end of the month', () => {
    expect(clampedDay(2026, 2, 31)).toBe('2026-02-28');
    expect(clampedDay(2028, 2, 30)).toBe('2028-02-29');
    expect(clampedDay(2026, 4, 31)).toBe('2026-04-30');
    expect(lastDayOf('2026-02')).toBe('2026-02-28');
    expect(lastDayOf('2024-02')).toBe('2024-02-29');
  });

  it('formats without Intl', () => {
    expect(formatDay('2026-12-04')).toBe('Fri, Dec 4, 2026');
    expect(formatMonth('2027-01')).toBe('Jan 2027');
    expect(localDayKey(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05');
  });
});

const monthly = (day: number, every = 1): Frequency => ({ kind: 'monthly', every, day });
const dates = (frequency: Frequency, start: string, count: number) =>
  Array.from({ length: count }, (_, n) => occurrence(frequency, start, n));

describe('recurrence dates', () => {
  it('repeats weekly on the start weekday', () => {
    expect(dates({ kind: 'weekly', every: 1 }, '2026-12-28', 3)).toEqual(['2026-12-28', '2027-01-04', '2027-01-11']);
    expect(dates({ kind: 'weekly', every: 2 }, '2026-02-26', 3)).toEqual(['2026-02-26', '2026-03-12', '2026-03-26']);
  });

  it('puts day 31 on the last day of shorter months without drifting', () => {
    expect(dates(monthly(31), '2026-01-31', 6)).toEqual([
      '2026-01-31',
      '2026-02-28',
      '2026-03-31',
      '2026-04-30',
      '2026-05-31',
      '2026-06-30',
    ]);
  });

  it('uses February 29 in leap years', () => {
    expect(dates(monthly(30), '2028-01-15', 3)).toEqual(['2028-01-30', '2028-02-29', '2028-03-30']);
    expect(dates(monthly(29), '2027-12-29', 4)).toEqual(['2027-12-29', '2028-01-29', '2028-02-29', '2028-03-29']);
  });

  it('starts next month when this month’s day has passed', () => {
    expect(occurrence(monthly(5), '2026-03-20', 0)).toBe('2026-04-05');
    expect(occurrence(monthly(20), '2026-03-20', 0)).toBe('2026-03-20');
    // The 31st in a 30-day month is the 30th, which is not before a start on the 30th.
    expect(occurrence(monthly(31), '2026-04-30', 0)).toBe('2026-04-30');
  });

  it('skips months for longer intervals, across years', () => {
    expect(dates(monthly(15, 3), '2026-11-01', 4)).toEqual(['2026-11-15', '2027-02-15', '2027-05-15', '2027-08-15']);
    expect(dates(monthly(31, 2), '2026-12-31', 3)).toEqual(['2026-12-31', '2027-02-28', '2027-04-30']);
  });

  it('puts a yearly February 29 on the 28th in common years', () => {
    const leapDay: Frequency = { kind: 'yearly', month: 2, day: 29 };
    expect(dates(leapDay, '2027-01-01', 6)).toEqual([
      '2027-02-28',
      '2028-02-29',
      '2029-02-28',
      '2030-02-28',
      '2031-02-28',
      '2032-02-29',
    ]);
    expect(dates(leapDay, '2099-03-01', 2)).toEqual(['2100-02-28', '2101-02-28']);
  });

  it('starts yearly rules next year once this year’s date has passed', () => {
    expect(occurrence({ kind: 'yearly', month: 1, day: 15 }, '2026-06-01', 0)).toBe('2027-01-15');
    expect(occurrence({ kind: 'yearly', month: 12, day: 25 }, '2026-06-01', 0)).toBe('2026-12-25');
  });

  it('finds the first occurrence after any day', () => {
    const random = seededRandom(11);
    const frequencies: Frequency[] = [
      { kind: 'weekly', every: 1 },
      { kind: 'weekly', every: 3 },
      monthly(31),
      monthly(1, 2),
      monthly(29, 12),
      { kind: 'yearly', month: 2, day: 29 },
    ];
    for (let i = 0; i < 300; i++) {
      const frequency = random.pick(frequencies);
      const start = addDays('2024-01-01', random.int(0, 800));
      const day = addDays(start, random.int(-30, 2000));
      const n = firstIndexAfter(frequency, start, day);
      expect(occurrence(frequency, start, n) > day).toBe(true);
      if (n > 0) expect(occurrence(frequency, start, n - 1) <= day).toBe(true);
    }
  });

  it('lists occurrences within a window and before the end date', () => {
    const rule = { frequency: monthly(31), start: '2026-01-01', end: '2026-05-15' };
    expect(occurrencesBetween(rule, '2026-02-01', '2026-12-31')).toEqual(['2026-02-28', '2026-03-31', '2026-04-30']);
    expect(occurrencesBetween(rule, '2026-02-01', '2026-12-31', 2)).toHaveLength(2);
  });

  it('validates and describes frequencies', () => {
    expect(frequencyError(monthly(0))).not.toBeNull();
    expect(frequencyError(monthly(31, 13))).not.toBeNull();
    expect(frequencyError({ kind: 'weekly', every: 0 })).not.toBeNull();
    expect(frequencyError({ kind: 'yearly', month: 2, day: 29 })).toBeNull();
    expect(frequencyError({ kind: 'yearly', month: 2, day: 30 })).toBe('Feb has no day 30.');
    expect(frequencyError({ kind: 'yearly', month: 4, day: 31 })).toBe('Apr has no day 31.');
    expect(describeFrequency(monthly(31))).toBe('Monthly on the last day');
    expect(describeFrequency(monthly(2, 3))).toBe('Every 3 months on the 2nd');
    expect(describeFrequency(monthly(11))).toBe('Monthly on the 11th');
    expect(describeFrequency(monthly(23))).toBe('Monthly on the 23rd');
    expect(describeFrequency({ kind: 'weekly', every: 2 })).toBe('Every 2 weeks');
    expect(describeFrequency({ kind: 'yearly', month: 2, day: 29 })).toBe('Yearly on Feb 29');
  });
});

describe('generating due transactions', () => {
  const rent: RecurringRule = {
    id: 'rent',
    template: { kind: 'expense', amount: 120000, accountId: 'bank', categoryId: 'c-rent', payee: 'Landlord', note: '' },
    frequency: monthly(31),
    start: '2026-01-10',
  };

  it('creates every occurrence up to today, once', () => {
    const first = generateDue(makeLedger({ recurring: [rent] }), '2026-04-30');
    expect(first.created.map((t) => t.date)).toEqual(['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30']);
    expect(first.created[0]).toEqual({ ...rent.template, id: generatedId('rent', '2026-01-31'), date: '2026-01-31', recurringId: 'rent' });
    expect(first.ledger.recurring[0].lastGenerated).toBe('2026-04-30');

    const again = generateDue(first.ledger, '2026-05-30');
    expect(again.created).toEqual([]);
    expect(again.ledger).toBe(first.ledger);

    const later = generateDue(first.ledger, '2026-05-31');
    expect(later.created.map((t) => t.date)).toEqual(['2026-05-31']);
    expect(nextDue(later.ledger.recurring[0])).toBe('2026-06-30');
  });

  it('does not recreate a generated transaction the user deleted', () => {
    const first = generateDue(makeLedger({ recurring: [rent] }), '2026-02-28');
    const deleted = { ...first.ledger, transactions: first.ledger.transactions.slice(1) };
    expect(generateDue(deleted, '2026-03-01').created).toEqual([]);
  });

  it('stops at the end date and caps a flood', () => {
    const ended = generateDue(makeLedger({ recurring: [{ ...rent, end: '2026-02-28' }] }), '2027-01-01');
    expect(ended.created).toHaveLength(2);
    expect(nextDue(ended.ledger.recurring[0])).toBeNull();

    const weekly = { ...rent, frequency: { kind: 'weekly', every: 1 } as Frequency, start: '2000-01-01' };
    const flood = generateDue(makeLedger({ recurring: [weekly] }), '2026-12-01');
    expect(flood.created).toHaveLength(500);
    expect(generateDue(flood.ledger, '2026-12-01').created).toHaveLength(500);
  });

  it('skips rules whose account was closed', () => {
    const ledger = makeLedger({ recurring: [rent] });
    ledger.accounts = ledger.accounts.map((account) => ({ ...account, closed: account.id === 'bank' }));
    expect(generateDue(ledger, '2026-12-01').created).toEqual([]);
  });

  it('lists upcoming occurrences soonest first', () => {
    const weekly: RecurringRule = { ...rent, id: 'gym', frequency: { kind: 'weekly', every: 2 }, start: '2026-03-02' };
    const next = upcoming(makeLedger({ recurring: [rent, weekly] }), '2026-03-10', 30);
    expect(next.map(({ rule, date }) => `${rule.id} ${date}`)).toEqual([
      'gym 2026-03-16',
      'gym 2026-03-30',
      'rent 2026-03-31',
    ]);
  });
});
