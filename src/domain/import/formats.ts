/**
 * Reading the dates and amounts banks write, and guessing which conventions a
 * statement uses from the values themselves.
 */
import { DayKey, isDayKey } from '../date';
import { Money } from '../money';

export type DateFormat = 'YMD' | 'DMY' | 'MDY' | 'YYYYMMDD';

export const DATE_FORMATS: readonly { format: DateFormat; label: string }[] = [
  { format: 'YMD', label: '2026-12-31' },
  { format: 'DMY', label: '31/12/2026' },
  { format: 'MDY', label: '12/31/2026' },
  { format: 'YYYYMMDD', label: '20261231' },
];

const MONTHS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
};

const pad = (value: number) => String(value).padStart(2, '0');

/** Two-digit years are taken to mean 2000–2069 or 1970–1999. */
function fullYear(text: string): number {
  const year = Number(text);
  if (text.length === 4) return year;
  return year < 70 ? 2000 + year : 1900 + year;
}

function build(year: number, month: number, day: number): DayKey | null {
  const key = `${String(year).padStart(4, '0')}-${pad(month)}-${pad(day)}`;
  return isDayKey(key) ? key : null;
}

/**
 * Reads a date in the given format. Separators may be "-", "/", "." or spaces,
 * a time after the date is ignored, and month names ("31 Dec 2026", "Dec 31,
 * 2026") are understood whatever the format says.
 */
export function parseDate(text: string, format: DateFormat): DayKey | null {
  const value = text.trim().replace(/[T\s]\d{1,2}:\d{2}(:\d{2})?(\.\d+)?(Z|[+-]\d{2}:?\d{2})?$/i, '').trim();
  const named = parseNamedMonth(value);
  if (named !== undefined) return named;
  if (format === 'YYYYMMDD') {
    const match = /^(\d{4})(\d{2})(\d{2})$/.exec(value);
    return match ? build(Number(match[1]), Number(match[2]), Number(match[3])) : null;
  }
  const parts = value.split(/[-/.\s]+/);
  if (parts.length !== 3 || parts.some((part) => !/^\d{1,4}$/.test(part))) return null;
  const [a, b, c] = parts;
  switch (format) {
    case 'YMD':
      return a.length === 4 ? build(Number(a), Number(b), Number(c)) : null;
    case 'DMY':
      return c.length === 4 || c.length === 2 ? build(fullYear(c), Number(b), Number(a)) : null;
    case 'MDY':
      return c.length === 4 || c.length === 2 ? build(fullYear(c), Number(a), Number(b)) : null;
  }
}

/** "31 Dec 2026", "31-Dec-26" or "Dec 31, 2026"; undefined when the text has no month name. */
function parseNamedMonth(value: string): DayKey | null | undefined {
  const dayFirst = /^(\d{1,2})[-\s.]([A-Za-z]{3,9})\.?[-\s.,]+(\d{2}|\d{4})$/.exec(value);
  const monthFirst = /^([A-Za-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4})$/.exec(value);
  if (dayFirst) {
    const name = dayFirst[2].toLowerCase();
    const month = MONTHS[name] ?? MONTHS[name.slice(0, 3)];
    return month === undefined ? null : build(fullYear(dayFirst[3]), month, Number(dayFirst[1]));
  }
  if (monthFirst) {
    const month = MONTHS[monthFirst[1].toLowerCase().slice(0, 3)];
    return month === undefined ? null : build(Number(monthFirst[3]), month, Number(monthFirst[2]));
  }
  return undefined;
}

/**
 * The date formats under which every sample reads as a real date, most likely
 * first. "03/04/2026" fits both DMY and MDY; a "13/04/2026" anywhere rules MDY out.
 */
export function detectDateFormats(samples: readonly string[]): DateFormat[] {
  const values = samples.map((sample) => sample.trim()).filter((sample) => sample !== '');
  if (values.length === 0) return [];
  // Day-first is the more common convention worldwide, so it is listed before month-first.
  return (['YMD', 'DMY', 'MDY', 'YYYYMMDD'] as const).filter((format) =>
    values.every((value) => parseDate(value, format) !== null),
  );
}

export type DecimalMark = '.' | ',';

export interface AmountStyle {
  decimal: DecimalMark;
}

/**
 * Reads a bank amount into minor units with its sign. Understands "1,234.56",
 * "1.234,56", "1 234,56", "-12.00", "12.00-", "(12.00)", "+5", "€12", "12 EUR"
 * and "12.00 CR" / "12.00 DR". Returns null for anything else, including more
 * decimals than the currency has.
 */
export function parseBankAmount(text: string, style: AmountStyle, digits: number): Money | null {
  let value = text.trim();
  if (value === '') return null;
  let negative = false;
  const credit = /\s*\b(CR|DR|Cr|Dr|cr|dr)\.?$/.exec(value);
  if (credit) {
    negative = credit[1].toLowerCase() === 'dr';
    value = value.slice(0, credit.index).trim();
  }
  if (/^\(.*\)$/.test(value)) {
    negative = !negative;
    value = value.slice(1, -1).trim();
  }
  // Currency codes and symbols on either side.
  value = value.replace(/^[A-Z]{3}\s*/, '').replace(/\s*[A-Z]{3}$/, '').replace(/[$€£¥₩₹]|CHF|kr/g, '').trim();
  if (/^[-−+]/.test(value)) {
    negative = value[0] !== '+' ? !negative : negative;
    value = value.slice(1).trim();
  } else if (/[-−]$/.test(value)) {
    negative = !negative;
    value = value.slice(0, -1).trim();
  }
  // Currency symbols may also sit between the sign and the number ("-$5").
  value = value.replace(/^[$€£¥₩₹]/, '').trim();

  const group = style.decimal === '.' ? /[,\s'  ]/g : /[.\s'  ]/g;
  const cleaned = value.replace(group, '');
  const pattern = style.decimal === '.' ? /^(\d+)(?:\.(\d*))?$/ : /^(\d+)(?:,(\d*))?$/;
  const match = pattern.exec(cleaned);
  if (!match) return null;
  const fraction = match[2] ?? '';
  if (fraction.length > digits || match[1].length > 13) return null;
  const amount = Number(match[1]) * 10 ** digits + Number(fraction.padEnd(digits, '0') || '0');
  return negative ? -amount : amount;
}

/**
 * Guesses the decimal mark from sample amounts: a mark followed by exactly one
 * or two digits at the end is a decimal mark; a mark followed by three digits is
 * ambiguous ("1,234" or "1,234 thousandths") and only counts when nothing else decides.
 */
export function detectDecimalMark(samples: readonly string[]): DecimalMark {
  let point = 0;
  let comma = 0;
  for (const sample of samples) {
    const value = sample.trim();
    const last = /([.,])(\d+)\D*$/.exec(value);
    if (!last) continue;
    const both = value.includes('.') && value.includes(',');
    if (both) {
      // Whichever comes last is the decimal mark.
      if (value.lastIndexOf('.') > value.lastIndexOf(',')) point += 2;
      else comma += 2;
    } else if (last[2].length !== 3) {
      if (last[1] === '.') point += 2;
      else comma += 2;
    } else if (last[1] === '.') {
      // "1.234" with no comma anywhere: most likely a European thousands group.
      comma += 1;
    } else {
      point += 1;
    }
  }
  return comma > point ? ',' : '.';
}
