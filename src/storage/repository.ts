import { EMPTY_LEDGER, Ledger } from '../domain/model';
import { SAVE_VERSION, decodeLedger, encodeLedger } from './codec';

/** The slice of AsyncStorage the app needs. */
export interface KeyValueStore {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
}

export const SAVE_KEY = 'coinnest/ledger';
/** A damaged save set aside when the user started over. */
export const DAMAGED_KEY = 'coinnest/ledger.damaged';
/** The save as written by an older version, kept before it is upgraded. */
export const OLD_VERSION_KEY = (version: number) => `coinnest/ledger.v${version}`;
/** The save as it was before the last restore from a backup. */
export const BEFORE_RESTORE_KEY = 'coinnest/ledger.before-restore';

export type LoadResult =
  | { status: 'ready'; data: Ledger }
  /** Something is stored but cannot be understood. */
  | { status: 'damaged'; error: string; raw: string }
  /** Storage itself could not be used, so nothing is known about the save. */
  | { status: 'unavailable'; error: string };

export interface LedgerRepository {
  load(): Promise<LoadResult>;
  save(data: Ledger): Promise<void>;
  /** Sets a damaged save aside and starts an empty ledger. */
  reset(damagedRaw: string): Promise<Ledger>;
  /** Replaces the ledger with a restored one, keeping the current save aside first. */
  restore(data: Ledger): Promise<void>;
}

export function createLedgerRepository(store: KeyValueStore): LedgerRepository {
  let pending: Promise<unknown> = Promise.resolve();

  /** Runs writes one at a time so an older state can never land after a newer one. */
  function put(key: string, value: string): Promise<void> {
    const result = pending.then(() => store.setItem(key, value));
    pending = result.catch(() => undefined);
    return result;
  }

  const save = (data: Ledger) => put(SAVE_KEY, encodeLedger(data));

  return {
    async load() {
      try {
        const raw = await store.getItem(SAVE_KEY);
        if (raw === null) return { status: 'ready', data: EMPTY_LEDGER };
        const decoded = decodeLedger(raw);
        if (!decoded.ok) return { status: 'damaged', error: decoded.error, raw };
        // The old save must be safe before anything newer can overwrite it.
        if (decoded.version < SAVE_VERSION) await put(OLD_VERSION_KEY(decoded.version), raw);
        return { status: 'ready', data: decoded.data };
      } catch (cause) {
        return { status: 'unavailable', error: String(cause) };
      }
    },
    save,
    async reset(damagedRaw) {
      await put(DAMAGED_KEY, damagedRaw);
      await save(EMPTY_LEDGER);
      return EMPTY_LEDGER;
    },
    async restore(data) {
      // Wait for queued writes so the copy set aside is the latest save.
      await pending;
      const current = await store.getItem(SAVE_KEY);
      if (current !== null) await put(BEFORE_RESTORE_KEY, current);
      await save(data);
    },
  };
}
