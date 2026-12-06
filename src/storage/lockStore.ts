/** Where the app lock is kept: apart from the ledger, so backups never carry the PIN hash. */
import { PinLock, parseLock } from '../domain/security/lock';
import { KeyValueStore } from './repository';

export const LOCK_KEY = 'coinnest/lock';

export interface LockLoad {
  lock: PinLock | null;
  /**
   * Something was stored but could not be read. The app then opens unlocked and
   * says so: refusing to open would lock the owner out of data that is not
   * encrypted anyway.
   */
  damaged: boolean;
}

export interface LockStore {
  load(): Promise<LockLoad>;
  save(lock: PinLock | null): Promise<void>;
}

export function createLockStore(store: KeyValueStore): LockStore {
  return {
    async load() {
      const raw = await store.getItem(LOCK_KEY);
      if (raw === null || raw === 'null') return { lock: null, damaged: false };
      try {
        const lock = parseLock(JSON.parse(raw));
        return { lock, damaged: lock === null };
      } catch {
        return { lock: null, damaged: true };
      }
    },
    save: (lock) => store.setItem(LOCK_KEY, JSON.stringify(lock)),
  };
}
