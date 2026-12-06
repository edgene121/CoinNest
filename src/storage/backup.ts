/**
 * Backups: the whole ledger in one JSON file with a checksum. Restoring reads
 * backups made by this or any older version (upgrading them the same way an
 * old save is upgraded) and also accepts a bare save copied from the device.
 */
import { DayKey } from '../domain/date';
import { Ledger } from '../domain/model';
import { sha256, toHex, utf8 } from '../domain/security/sha256';
import { SAVE_VERSION, decodeLedger, encodeLedger, isRecord } from './codec';

export const BACKUP_FORMAT = 'coinnest-backup';
/** The version of the wrapper around the save; the save inside has its own version. */
export const BACKUP_VERSION = 1;

export interface BackupSummary {
  accounts: number;
  transactions: number;
  recurring: number;
  goals: number;
  first?: DayKey;
  last?: DayKey;
}

export type ReadBackup =
  | {
      ok: true;
      ledger: Ledger;
      /** The save version inside the backup, before any upgrade. */
      saveVersion: number;
      /** When the backup was made; absent for a bare save. */
      createdAt?: string;
      summary: BackupSummary;
    }
  | { ok: false; error: string };

const checksum = (save: unknown) => toHex(sha256(utf8(JSON.stringify(save))));

export function createBackup(ledger: Ledger, createdAt: Date): string {
  const save = JSON.parse(encodeLedger(ledger));
  return JSON.stringify({
    format: BACKUP_FORMAT,
    backupVersion: BACKUP_VERSION,
    createdAt: createdAt.toISOString(),
    saveVersion: SAVE_VERSION,
    checksum: checksum(save),
    save,
  });
}

/** "coinnest-backup-2026-03-15.json" */
export function backupFileName(createdAt: Date): string {
  return `coinnest-backup-${createdAt.toISOString().slice(0, 10)}.json`;
}

export function summarize(ledger: Ledger): BackupSummary {
  const dates = ledger.transactions.map((transaction) => transaction.date).sort();
  const summary: BackupSummary = {
    accounts: ledger.accounts.length,
    transactions: ledger.transactions.length,
    recurring: ledger.recurring.length,
    goals: ledger.goals.length,
  };
  if (dates.length > 0) {
    summary.first = dates[0];
    summary.last = dates[dates.length - 1];
  }
  return summary;
}

export function readBackup(text: string): ReadBackup {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.trim());
  } catch {
    return { ok: false, error: 'This is not a CoinNest backup: it is not valid JSON.' };
  }
  if (!isRecord(parsed)) return { ok: false, error: 'This is not a CoinNest backup.' };

  let save: unknown = parsed;
  let createdAt: string | undefined;
  if (parsed.format === BACKUP_FORMAT) {
    if (typeof parsed.backupVersion !== 'number' || parsed.backupVersion > BACKUP_VERSION) {
      return { ok: false, error: 'This backup was made by a newer version of CoinNest. Update the app to restore it.' };
    }
    if (!isRecord(parsed.save)) return { ok: false, error: 'The backup has no budget in it.' };
    if (parsed.checksum !== checksum(parsed.save)) {
      return { ok: false, error: 'The backup was changed or cut short after it was made: its checksum does not match.' };
    }
    save = parsed.save;
    if (typeof parsed.createdAt === 'string') createdAt = parsed.createdAt;
  } else if (!('version' in parsed) || !('accounts' in parsed)) {
    return { ok: false, error: 'This is not a CoinNest backup.' };
  }

  const version = isRecord(save) ? save.version : undefined;
  if (typeof version === 'number' && version > SAVE_VERSION) {
    return { ok: false, error: 'This backup was made by a newer version of CoinNest. Update the app to restore it.' };
  }
  const decoded = decodeLedger(JSON.stringify(save));
  if (!decoded.ok) return { ok: false, error: `The backup could not be read: ${decoded.error}` };
  return {
    ok: true,
    ledger: decoded.data,
    saveVersion: decoded.version,
    ...(createdAt !== undefined ? { createdAt } : {}),
    summary: summarize(decoded.data),
  };
}
