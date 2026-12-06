import { addPlanned } from '../../src/domain/forecast/planned';
import { Ledger } from '../../src/domain/model';
import { createLock } from '../../src/domain/security/lock';
import { BACKUP_FORMAT, backupFileName, createBackup, readBackup, summarize } from '../../src/storage/backup';
import { SAVE_VERSION, encodeLedger } from '../../src/storage/codec';
import { LOCK_KEY, createLockStore } from '../../src/storage/lockStore';
import { BEFORE_RESTORE_KEY, SAVE_KEY, createLedgerRepository } from '../../src/storage/repository';
import { expense, income, makeLedger, memoryStore } from '../helpers';

const MADE = new Date(Date.UTC(2026, 2, 15, 8, 30));

/** Built once: the helpers number ids from a shared counter. */
const SAMPLE: Ledger = build();
const sample = (): Ledger => structuredClone(SAMPLE);

function build(): Ledger {
  const ledger = makeLedger({
    transactions: [{ ...income('2026-01-01', 300_000), payee: 'Employer' }, { ...expense('2026-02-03', 1_234, 'c-dining', 'card'), tags: ['café'], payee: 'Café ☕' }],
    settings: { currency: 'EUR', overspend: 'carry' },
  });
  return addPlanned(ledger, { date: '2026-04-01', kind: 'expense', amount: 5_000, accountId: 'bank', note: 'Tyres' }, 'p1');
}

describe('backups', () => {
  it('round-trips the whole ledger', () => {
    const text = createBackup(sample(), MADE);
    const wrapper = JSON.parse(text);
    expect(wrapper).toMatchObject({ format: BACKUP_FORMAT, backupVersion: 1, saveVersion: SAVE_VERSION, createdAt: '2026-03-15T08:30:00.000Z' });
    expect(wrapper.checksum).toMatch(/^[0-9a-f]{64}$/);
    expect(readBackup(text)).toEqual({
      ok: true,
      ledger: sample(),
      saveVersion: SAVE_VERSION,
      createdAt: '2026-03-15T08:30:00.000Z',
      summary: { accounts: 3, transactions: 2, recurring: 0, goals: 0, first: '2026-01-01', last: '2026-02-03' },
    });
    expect(backupFileName(MADE)).toBe('coinnest-backup-2026-03-15.json');
    expect(summarize(makeLedger())).toEqual({ accounts: 3, transactions: 0, recurring: 0, goals: 0 });
  });

  it('notices a backup that was edited or cut short', () => {
    const wrapper = JSON.parse(createBackup(sample(), MADE));
    wrapper.save.transactions[0].amount = 999_999;
    expect(readBackup(JSON.stringify(wrapper))).toEqual({
      ok: false,
      error: 'The backup was changed or cut short after it was made: its checksum does not match.',
    });
    const text = createBackup(sample(), MADE);
    expect(readBackup(text.slice(0, text.length - 40)).ok).toBe(false);
  });

  it('upgrades a backup of an older save', () => {
    // A stage 1 save: version 1, without the lists stage 2 added.
    const { rules, debts, rates, reconciliations, planned, forecast, importProfiles, imports, ...old } = JSON.parse(encodeLedger(makeLedger({ transactions: [income('2026-01-01', 1_000)] })));
    expect([rules, debts, rates, reconciliations, planned, importProfiles, imports].every((list) => list.length === 0) && forecast !== undefined).toBe(true);
    const v1 = { ...old, version: 1 };
    const result = readBackup(JSON.stringify(v1));
    expect(result).toMatchObject({ ok: true, saveVersion: 1, summary: { transactions: 1 } });
    expect(result.ok && result.ledger.planned).toEqual([]);
    expect(result).not.toHaveProperty('createdAt');
  });

  it('refuses newer versions and things that are not backups', () => {
    const wrapper = JSON.parse(createBackup(sample(), MADE));
    expect(readBackup(JSON.stringify({ ...wrapper, backupVersion: 2 }))).toEqual({
      ok: false,
      error: 'This backup was made by a newer version of CoinNest. Update the app to restore it.',
    });
    const newer = { ...JSON.parse(encodeLedger(sample())), version: SAVE_VERSION + 1 };
    expect(readBackup(JSON.stringify(newer))).toMatchObject({ ok: false, error: expect.stringMatching(/newer version/) });
    expect(readBackup('not json')).toEqual({ ok: false, error: 'This is not a CoinNest backup: it is not valid JSON.' });
    expect(readBackup('[1, 2]')).toEqual({ ok: false, error: 'This is not a CoinNest backup.' });
    expect(readBackup('{"hello": "world"}')).toEqual({ ok: false, error: 'This is not a CoinNest backup.' });
    expect(readBackup(JSON.stringify({ ...wrapper, save: null }))).toEqual({ ok: false, error: 'The backup has no budget in it.' });
    const broken = { ...JSON.parse(encodeLedger(sample())), accounts: 'none' };
    expect(readBackup(JSON.stringify(broken))).toEqual({ ok: false, error: 'The backup could not be read: The save has no accounts list.' });
  });

  it('keeps the current save aside when restoring', async () => {
    const before = encodeLedger(makeLedger());
    const memory = memoryStore({ [SAVE_KEY]: before });
    const repository = createLedgerRepository(memory.store);
    await repository.restore(sample());
    expect(memory.values.get(BEFORE_RESTORE_KEY)).toBe(before);
    expect(await repository.load()).toEqual({ status: 'ready', data: sample() });
    const empty = memoryStore();
    await createLedgerRepository(empty.store).restore(sample());
    expect(empty.values.has(BEFORE_RESTORE_KEY)).toBe(false);
  });
});

describe('lock storage', () => {
  const lock = createLock('2580', Uint8Array.from({ length: 16 }, (_, index) => index), 1000);

  it('saves, loads and turns off the lock', async () => {
    const memory = memoryStore();
    const store = createLockStore(memory.store);
    expect(await store.load()).toEqual({ lock: null, damaged: false });
    await store.save(lock);
    expect(await store.load()).toEqual({ lock, damaged: false });
    await store.save(null);
    expect(await store.load()).toEqual({ lock: null, damaged: false });
  });

  it('reports a damaged lock instead of locking the owner out', async () => {
    for (const raw of ['{', '{"version":1}']) {
      const store = createLockStore(memoryStore({ [LOCK_KEY]: raw }).store);
      expect(await store.load()).toEqual({ lock: null, damaged: true });
    }
  });

  it('is never part of a backup', () => {
    expect(createBackup(sample(), MADE)).not.toContain(lock.hash);
    expect(createBackup(sample(), MADE)).not.toContain('salt');
  });
});
