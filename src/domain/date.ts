/**
 * Calendar days and months. A DayKey is a local calendar date ("YYYY-MM-DD")
 * and a MonthKey a calendar month ("YYYY-MM"), neither with a time or zone.
 * Arithmetic runs in UTC so daylight saving changes cannot skip or repeat a day.
 */
export type DayKey = string;
export type MonthKey = string;

const MS_PER_DAY = 86_400_000;
const DAY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const MONTH_PATTERN = /^(\d{4})-(\d{2})$/;

const pad = (value: number, width = 2) => String(value).padStart(width, '0');

function toUtcMs(day: DayKey): number {
  const match = DAY_PATTERN.exec(day);
  if (!match) throw new Error(`Invalid day key: ${day}`);
  return Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
}

function fromUtcMs(ms: number): DayKey {
  const date = new Date(ms);
  return `${pad(date.getUTCFullYear(), 4)}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}

/** True only for well-formed keys naming a real date (rejects 2026-02-30). */
export function isDayKey(value: unknown): value is DayKey {
  if (typeof value !== 'string' || !DAY_PATTERN.test(value)) return false;
  return fromUtcMs(toUtcMs(value)) === value;
}

export function isMonthKey(value: unknown): value is MonthKey {
  if (typeof value !== 'string') return false;
  const match = MONTH_PATTERN.exec(value);
  return match !== null && Number(match[2]) >= 1 && Number(match[2]) <= 12;
}

/** The calendar day the user is living in, according to the device's local time. */
export function localDayKey(now: Date): DayKey {
  return `${pad(now.getFullYear(), 4)}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

export function addDays(day: DayKey, amount: number): DayKey {
  return fromUtcMs(toUtcMs(day) + amount * MS_PER_DAY);
}

/** Whole days from `from` to `to`; negative when `to` is earlier. */
export function daysBetween(from: DayKey, to: DayKey): number {
  return Math.round((toUtcMs(to) - toUtcMs(from)) / MS_PER_DAY);
}

export function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

const MONTH_LENGTHS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

/** `month` is 1–12. */
export function daysInMonth(year: number, month: number): number {
  return month === 2 && isLeapYear(year) ? 29 : MONTH_LENGTHS[month - 1];
}

export function dayParts(day: DayKey): { year: number; month: number; day: number } {
  const [year, month, date] = day.split('-').map(Number);
  return { year, month, day: date };
}

export function monthParts(month: MonthKey): { year: number; month: number } {
  const [year, value] = month.split('-').map(Number);
  return { year, month: value };
}

export function makeMonth(year: number, month: number): MonthKey {
  return `${pad(year, 4)}-${pad(month)}`;
}

/**
 * The date `day` of the given month, moved back to the month's last day when the
 * month is shorter (day 31 in April is April 30; day 29 in a common February is the 28th).
 */
export function clampedDay(year: number, month: number, day: number): DayKey {
  return `${pad(year, 4)}-${pad(month)}-${pad(Math.min(day, daysInMonth(year, month)))}`;
}

export function monthOf(day: DayKey): MonthKey {
  return day.slice(0, 7);
}

export function addMonths(month: MonthKey, amount: number): MonthKey {
  const { year, month: value } = monthParts(month);
  const index = year * 12 + (value - 1) + amount;
  return makeMonth(Math.floor(index / 12), (index % 12) + 1);
}

/** Whole months from `from` to `to`; negative when `to` is earlier. */
export function monthsBetween(from: MonthKey, to: MonthKey): number {
  const a = monthParts(from);
  const b = monthParts(to);
  return (b.year - a.year) * 12 + (b.month - a.month);
}

/** Every month from `from` through `to` inclusive; empty if `to` precedes `from`. */
export function monthRange(from: MonthKey, to: MonthKey): MonthKey[] {
  const length = Math.max(0, monthsBetween(from, to) + 1);
  return Array.from({ length }, (_, index) => addMonths(from, index));
}

export function firstDayOf(month: MonthKey): DayKey {
  return `${month}-01`;
}

export function lastDayOf(month: MonthKey): DayKey {
  const { year, month: value } = monthParts(month);
  return clampedDay(year, value, 31);
}

const WEEKDAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function monthName(month: number): string {
  return MONTH_NAMES[month - 1];
}

/** e.g. "Fri, Dec 4, 2026". Hand-rolled so output does not depend on device Intl support. */
export function formatDay(day: DayKey): string {
  const date = new Date(toUtcMs(day));
  return `${WEEKDAY_NAMES[date.getUTCDay()]}, ${MONTH_NAMES[date.getUTCMonth()]} ${date.getUTCDate()}, ${date.getUTCFullYear()}`;
}

/** e.g. "Dec 2026". */
export function formatMonth(month: MonthKey): string {
  const { year, month: value } = monthParts(month);
  return `${MONTH_NAMES[value - 1]} ${year}`;
}

/** e.g. "Dec 26", for chart labels. */
export function formatShortMonth(month: MonthKey): string {
  const { year, month: value } = monthParts(month);
  return `${MONTH_NAMES[value - 1]} ${String(year).slice(2)}`;
}
