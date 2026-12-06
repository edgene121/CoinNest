/**
 * Which column of a statement holds what, guessed from the header names and the
 * values, and the reading of one row into an amount, date, payee and note.
 */
import { DayKey } from '../date';
import { Money } from '../money';
import { DateFormat, DecimalMark, detectDateFormats, detectDecimalMark, parseBankAmount, parseDate } from './formats';

export type AmountColumns =
  /** One column; negative values are money going out. */
  | { mode: 'signed'; column: number; invert: boolean }
  /** Separate columns for money out and money in; either may be empty on a row. */
  | { mode: 'split'; debit: number; credit: number }
  /** An unsigned amount plus a column saying which way it went ("DR"/"CR", "Debit"/"Credit"). */
  | { mode: 'direction'; column: number; direction: number };

export interface ColumnMapping {
  hasHeader: boolean;
  date: number;
  dateFormat: DateFormat;
  amount: AmountColumns;
  decimal: DecimalMark;
  payee: number;
  /** Extra columns joined into the note, such as a reference or memo. */
  notes: number[];
}

const HEADER_HINTS = {
  date: /^(date|booking ?date|transaction ?date|posted|posting ?date|value ?date|datum|fecha|buchungstag)$/i,
  amount: /^(amount|value|betrag|importe|montant|transaction ?amount|amount ?\(.*\))$/i,
  debit: /^(debit|debits|withdrawal|withdrawals|money ?out|paid ?out|out|outflow|spent)( amount)?$/i,
  credit: /^(credit|credits|deposit|deposits|money ?in|paid ?in|in|inflow|received)( amount)?$/i,
  direction: /^(type|dr\/cr|cr\/dr|debit\/credit|direction|transaction ?type)$/i,
  payee: /^(payee|description|merchant|name|details|narrative|counterparty|beneficiary|transaction ?description|empfänger|concepto)$/i,
  note: /^(memo|note|notes|reference|ref|category|remarks|verwendungszweck)$/i,
};

/** "Money out" style words in a direction column. */
const OUT_WORDS = /^(dr|debit|d|out|withdrawal|payment|purchase|-)$/i;

const looksLikeAmount = (value: string) => /^[(\-−+]?\s*[$€£¥₩₹]?\s*\d[\d.,\s']*\)?\s*(-|CR|DR)?$/i.test(value.trim());

/** Whether `row` reads as a header: mostly text that is not a date or an amount. */
export function looksLikeHeader(row: readonly string[]): boolean {
  const named = row.filter((value) => Object.values(HEADER_HINTS).some((hint) => hint.test(value.trim())));
  if (named.length >= 2) return true;
  const numeric = row.filter((value) => looksLikeAmount(value) || detectDateFormats([value]).length > 0);
  return numeric.length === 0 && row.some((value) => value.trim() !== '');
}

function findColumn(header: readonly string[], hint: RegExp, taken: Set<number>): number {
  const index = header.findIndex((name, column) => !taken.has(column) && hint.test(name.trim()));
  if (index >= 0) taken.add(index);
  return index;
}

export interface MappingGuess {
  mapping: ColumnMapping;
  /** Date formats that fit every value in the date column; more than one means the user should confirm. */
  dateFormats: DateFormat[];
}

/**
 * Proposes a mapping for a statement table. Header names decide where they are
 * clear; otherwise columns are judged by their values: the column where every
 * value is a date, the numeric columns for amounts, the longest text for the payee.
 */
export function guessMapping(rows: readonly string[][]): MappingGuess | null {
  if (rows.length === 0) return null;
  const width = Math.max(...rows.map((row) => row.length));
  const hasHeader = looksLikeHeader(rows[0]);
  const header = hasHeader ? rows[0] : [];
  const body = (hasHeader ? rows.slice(1) : rows).slice(0, 200);
  const values = (column: number) => body.map((row) => row[column] ?? '').filter((value) => value.trim() !== '');
  const taken = new Set<number>();

  let date = findColumn(header, HEADER_HINTS.date, taken);
  if (date < 0) {
    date = Array.from({ length: width }, (_, column) => column).find(
      (column) => values(column).length > 0 && detectDateFormats(values(column)).length > 0,
    ) ?? -1;
    if (date >= 0) taken.add(date);
  }
  if (date < 0) return null;

  const amountColumn = findColumn(header, HEADER_HINTS.amount, taken);
  const debit = findColumn(header, HEADER_HINTS.debit, taken);
  const credit = findColumn(header, HEADER_HINTS.credit, taken);
  const direction = findColumn(header, HEADER_HINTS.direction, taken);
  let amount: AmountColumns | null = null;
  if (debit >= 0 && credit >= 0) amount = { mode: 'split', debit, credit };
  else if (amountColumn >= 0 && direction >= 0) amount = { mode: 'direction', column: amountColumn, direction };
  else if (amountColumn >= 0) amount = { mode: 'signed', column: amountColumn, invert: false };
  else {
    const numeric = Array.from({ length: width }, (_, column) => column).filter(
      (column) => !taken.has(column) && values(column).length > 0 && values(column).every(looksLikeAmount),
    );
    // Two numeric columns that are never both filled are money out and money in.
    const [first, second] = numeric;
    if (second !== undefined && body.every((row) => (row[first] ?? '').trim() === '' || (row[second] ?? '').trim() === '')) {
      amount = { mode: 'split', debit: first, credit: second };
      taken.add(first).add(second);
    } else if (first !== undefined) {
      amount = { mode: 'signed', column: first, invert: false };
      taken.add(first);
    }
  }
  if (amount === null) return null;

  let payee = findColumn(header, HEADER_HINTS.payee, taken);
  if (payee < 0) {
    const textColumns = Array.from({ length: width }, (_, column) => column).filter((column) => !taken.has(column));
    const length = (column: number) => values(column).reduce((total, value) => total + value.length, 0);
    payee = textColumns.sort((a, b) => length(b) - length(a))[0] ?? -1;
    if (payee >= 0) taken.add(payee);
  }
  const notes: number[] = [];
  for (let column = 0; column < width; column++) {
    if (HEADER_HINTS.note.test((header[column] ?? '').trim()) && !taken.has(column)) notes.push(column);
  }

  const amountSamples =
    amount.mode === 'split' ? [...values(amount.debit), ...values(amount.credit)] : values(amount.column);
  const dateFormats = detectDateFormats(values(date));
  return {
    mapping: {
      hasHeader,
      date,
      dateFormat: dateFormats[0] ?? 'YMD',
      amount,
      decimal: detectDecimalMark(amountSamples),
      payee,
      notes,
    },
    dateFormats,
  };
}

export interface ReadRow {
  date: DayKey;
  /** Positive for money in, negative for money out. */
  amount: Money;
  payee: string;
  note: string;
}

export type RowResult = { ok: true; row: ReadRow } | { ok: false; error: string };

/** Reads one statement row with a mapping. */
export function readRow(row: readonly string[], mapping: ColumnMapping, digits: number): RowResult {
  const cell = (column: number) => (column >= 0 ? (row[column] ?? '').trim() : '');
  const date = parseDate(cell(mapping.date), mapping.dateFormat);
  if (date === null) return { ok: false, error: `Unreadable date "${cell(mapping.date)}".` };
  const style = { decimal: mapping.decimal };
  const read = (column: number) => parseBankAmount(cell(column), style, digits);

  let amount: Money | null;
  const columns = mapping.amount;
  switch (columns.mode) {
    case 'signed': {
      const value = read(columns.column);
      amount = value === null ? null : columns.invert ? -value : value;
      break;
    }
    case 'split': {
      const out = cell(columns.debit) === '' ? 0 : read(columns.debit);
      const into = cell(columns.credit) === '' ? 0 : read(columns.credit);
      // Some banks write debits as negative numbers already; the column decides the direction.
      amount = out === null || into === null ? null : Math.abs(into) - Math.abs(out);
      break;
    }
    case 'direction': {
      const value = read(columns.column);
      amount = value === null ? null : OUT_WORDS.test(cell(columns.direction)) ? -Math.abs(value) : Math.abs(value);
      break;
    }
  }
  if (amount === null) return { ok: false, error: 'Unreadable amount.' };
  if (amount === 0) return { ok: false, error: 'The amount is zero.' };
  const note = mapping.notes.map(cell).filter((value) => value !== '').join(' · ');
  return { ok: true, row: { date, amount, payee: cell(mapping.payee).replace(/\s+/g, ' '), note } };
}

/** Identifies a statement layout by its header, so a mapping can be remembered for the next file. */
export function headerSignature(header: readonly string[]): string {
  return header.map((name) => name.trim().toLowerCase().replace(/\s+/g, ' ')).join('|');
}
