/**
 * Importing a bank statement: reading every row with a mapping, categorizing,
 * flagging duplicates, and adding the rows the user keeps as one undoable batch.
 */
import { DayKey } from '../date';
import { Currency } from '../money';
import { ImportProfile, Ledger, Transaction } from '../model';
import { templateError } from '../transactions';
import { CsvTable, findTableStart } from './csv';
import { DuplicateKind, findDuplicates } from './duplicates';
import { ColumnMapping, ReadRow, guessMapping, headerSignature, readRow } from './mapping';
import { CategorySource, categorize } from './rules';

export type RowStatus = 'new' | DuplicateKind | 'uncategorized' | 'error';

export interface PreviewRow {
  /** Position in the statement's data rows, from 0. */
  index: number;
  status: RowStatus;
  /** What the row reads as; absent when it could not be read. */
  read?: ReadRow;
  error?: string;
  categoryId?: string;
  payee?: string;
  categorySource?: CategorySource;
  duplicateOf?: string;
  /** Whether the row is ticked for import by default. */
  selected: boolean;
}

export interface ImportOptions {
  accountId: string;
  /** Used for rows no rule or past payee could categorize. */
  fallbackExpense?: string;
  fallbackIncome?: string;
  windowDays?: number;
}

export interface Prepared {
  /** The table without any preamble above the header. */
  rows: string[][];
  header: string[];
  data: string[][];
  mapping: ColumnMapping | null;
  /** True when the mapping was remembered from an earlier import of the same layout. */
  remembered: boolean;
  /** Date formats that fit the date column, when it is ambiguous. */
  dateFormats: string[];
}

/** Finds the table, then a remembered mapping for its header or a fresh guess. */
export function prepareStatement(ledger: Ledger, table: CsvTable): Prepared {
  const rows = table.rows.slice(findTableStart(table.rows));
  const guess = guessMapping(rows);
  const hasHeader = guess?.mapping.hasHeader ?? false;
  const header = hasHeader ? rows[0] : [];
  const profile = hasHeader ? findProfile(ledger, header) : undefined;
  const mapping = profile?.mapping ?? guess?.mapping ?? null;
  return {
    rows,
    header,
    data: mapping?.hasHeader ? rows.slice(1) : rows,
    mapping,
    remembered: profile !== undefined,
    dateFormats: guess?.dateFormats ?? [],
  };
}

export function findProfile(ledger: Ledger, header: readonly string[]): ImportProfile | undefined {
  const signature = headerSignature(header);
  return ledger.importProfiles.find((profile) => profile.signature === signature);
}

export function previewImport(
  ledger: Ledger,
  data: readonly string[][],
  mapping: ColumnMapping,
  currency: Currency,
  options: ImportOptions,
): PreviewRow[] {
  const reads = data.map((row) => readRow(row, mapping, currency.digits));
  const okRows = reads.flatMap((result, index) => (result.ok ? [{ index, row: result.row }] : []));
  const duplicates = findDuplicates(ledger.transactions, options.accountId, okRows.map(({ row }) => row), options.windowDays);
  const duplicateByIndex = new Map(okRows.map(({ index }, position) => [index, duplicates[position]]));

  return reads.map((result, index): PreviewRow => {
    if (!result.ok) return { index, status: 'error', error: result.error, selected: false };
    const read = result.row;
    const kind = read.amount < 0 ? 'expense' : 'income';
    const match = categorize(ledger, { payee: read.payee, amount: Math.abs(read.amount), kind, accountId: options.accountId });
    const fallback = kind === 'expense' ? options.fallbackExpense : options.fallbackIncome;
    const categoryId = match?.categoryId ?? fallback;
    const duplicate = duplicateByIndex.get(index) ?? null;
    const status: RowStatus = duplicate !== null ? duplicate.kind : categoryId === undefined ? 'uncategorized' : 'new';
    const row: PreviewRow = { index, status, read, payee: match?.payee ?? read.payee, selected: status === 'new' };
    if (categoryId !== undefined) row.categoryId = categoryId;
    if (match !== null) row.categorySource = match.source;
    if (duplicate !== null) row.duplicateOf = duplicate.transactionId;
    return row;
  });
}

export interface ImportSummary {
  total: number;
  selected: number;
  byStatus: Record<RowStatus, number>;
  /** Net change to the account from the selected rows. */
  net: number;
  from?: DayKey;
  to?: DayKey;
}

export function summarizePreview(rows: readonly PreviewRow[]): ImportSummary {
  const byStatus: Record<RowStatus, number> = { new: 0, duplicate: 0, possible: 0, uncategorized: 0, error: 0 };
  let net = 0;
  let from: DayKey | undefined;
  let to: DayKey | undefined;
  for (const row of rows) {
    byStatus[row.status]++;
    if (!row.selected || row.read === undefined) continue;
    net += row.read.amount;
    if (from === undefined || row.read.date < from) from = row.read.date;
    if (to === undefined || row.read.date > to) to = row.read.date;
  }
  return { total: rows.length, selected: rows.filter((row) => row.selected).length, byStatus, net, from, to };
}

/**
 * Adds the selected rows as transactions in one batch. Rows without a category
 * are skipped; a mapping for a statement with a header is remembered for next time.
 */
export function applyImport(
  ledger: Ledger,
  rows: readonly PreviewRow[],
  options: { accountId: string; importId: string; today: DayKey; header: readonly string[]; mapping: ColumnMapping },
): { ledger: Ledger; added: number } {
  const added: Transaction[] = [];
  for (const row of rows) {
    if (!row.selected || row.read === undefined || row.categoryId === undefined) continue;
    const transaction: Transaction = {
      id: `${options.importId}#${row.index}`,
      kind: row.read.amount < 0 ? 'expense' : 'income',
      date: row.read.date,
      amount: Math.abs(row.read.amount),
      accountId: options.accountId,
      categoryId: row.categoryId,
      payee: (row.payee ?? row.read.payee).slice(0, 80),
      note: row.read.note.slice(0, 500),
      importId: options.importId,
    };
    const error = templateError(ledger, transaction);
    if (error !== null) throw new Error(`Row ${row.index + 1}: ${error}`);
    added.push(transaction);
  }
  if (added.length === 0) return { ledger, added: 0 };

  let importProfiles = ledger.importProfiles;
  if (options.header.length > 0) {
    const signature = headerSignature(options.header);
    const profile: ImportProfile = { signature, accountId: options.accountId, mapping: options.mapping };
    importProfiles = [...importProfiles.filter((item) => item.signature !== signature), profile];
  }
  const record = { id: options.importId, accountId: options.accountId, importedOn: options.today, count: added.length };
  return {
    ledger: {
      ...ledger,
      transactions: [...ledger.transactions, ...added],
      importProfiles,
      imports: [...ledger.imports, record],
    },
    added: added.length,
  };
}

/** Removes every transaction an import added that is still there, and the import's record. */
export function undoImport(ledger: Ledger, importId: string): Ledger {
  return {
    ...ledger,
    transactions: ledger.transactions.filter((transaction) => transaction.importId !== importId),
    imports: ledger.imports.filter((record) => record.id !== importId),
  };
}

/** How many of an import's transactions remain (some may have been deleted or edited away). */
export function remainingFromImport(ledger: Ledger, importId: string): number {
  return ledger.transactions.filter((transaction) => transaction.importId === importId).length;
}
