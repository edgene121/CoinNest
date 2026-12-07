import { setAssignment } from '../../src/domain/budget';
import { EMPTY_LEDGER, Ledger } from '../../src/domain/model';
import { SAVE_VERSION, decodeLedger, encodeLedger } from '../../src/storage/codec';
import { DAMAGED_KEY, KeyValueStore, OLD_VERSION_KEY, SAVE_KEY, createLedgerRepository } from '../../src/storage/repository';
import { expense, income, makeLedger, memoryStore, transfer } from '../helpers';

function buildLedger(): Ledger {
  let ledger = makeLedger({
    transactions: [
      { ...income('2026-01-01', 300000), payee: 'Employer', note: 'January' },
      expense('2026-01-02', 1234, 'c-dining', 'card'),
      transfer('2026-01-03', 5000, 'bank', 'save'),
      { ...expense('2026-01-15', 4500, 'c-phone'), recurringId: 'r1' },
    ],
    recurring: [
      {
        id: 'r1',
        template: { kind: 'expense', amount: 4500, accountId: 'bank', categoryId: 'c-phone', payee: 'Phone', note: '' },
        frequency: { kind: 'monthly', every: 1, day: 15 },
        start: '2026-01-01',
        lastGenerated: '2026-01-15',
      },
      {
        id: 'r2',
        template: { kind: 'transfer', amount: 100, accountId: 'bank', toAccountId: 'save', payee: '', note: '' },
        frequency: { kind: 'yearly', month: 2, day: 29 },
        start: '2026-01-01',
        end: '2030-01-01',
      },
    ],
    goals: [
      { id: 'g1', name: 'Trip', target: 100000, targetMonth: '2026-12', categoryId: 'c-vacation' },
      { id: 'g2', name: 'Cushion', target: 50000, categoryId: 'c-emergency' },
    ],
    settings: { currency: 'EUR', overspend: 'reset' },
  });
  ledger.accounts[2] = { ...ledger.accounts[2], closed: true, openingBalance: -50 };
  ledger = setAssignment(ledger, '2026-01', 'c-dining', 2000);
  return ledger;
}

const FULL = buildLedger();
const fullLedger = () => structuredClone(FULL);

const tamper = (change: (save: Record<string, any>) => void) => {
  const save = JSON.parse(encodeLedger(fullLedger()));
  change(save);
  return decodeLedger(JSON.stringify(save));
};

describe('save format', () => {
  it('round-trips a full ledger', () => {
    expect(decodeLedger(encodeLedger(fullLedger()))).toEqual({ ok: true, version: SAVE_VERSION, data: fullLedger() });
    expect(decodeLedger(encodeLedger(EMPTY_LEDGER))).toEqual({ ok: true, version: SAVE_VERSION, data: EMPTY_LEDGER });
  });

  it('drops unknown fields and zero assignments', () => {
    const result = tamper((save) => {
      save.extra = true;
      save.accounts[0].color = 'red';
      save.assignments['2026-02'] = { 'c-rent': 0 };
    });
    expect(result).toEqual({ ok: true, version: SAVE_VERSION, data: fullLedger() });
  });

  it.each<[string, (save: Record<string, any>) => void, string]>([
    ['a future version', (s) => (s.version = SAVE_VERSION + 1), `Unsupported save version: ${SAVE_VERSION + 1}.`],
    ['no version', (s) => delete s.version, 'Unsupported save version: undefined.'],
    ['a fractional amount', (s) => (s.transactions[1].amount = 12.34), 'Transactions #2 in the save is damaged.'],
    ['a negative amount', (s) => (s.transactions[1].amount = -5), 'Transactions #2 in the save is damaged.'],
    ['an impossible date', (s) => (s.transactions[0].date = '2026-02-30'), 'Transactions #1 in the save is damaged.'],
    ['a transfer with a category', (s) => (s.transactions[2].categoryId = 'c-rent'), 'Transactions #3 in the save is damaged.'],
    ['a duplicate id', (s) => (s.accounts[1].id = 'bank'), 'The save has duplicate accounts.'],
    ['a missing account', (s) => (s.transactions[0].accountId = 'gone'), 'A transaction refers to something that is missing.'],
    ['a transfer to itself', (s) => (s.transactions[2].toAccountId = 'bank'), 'A transaction refers to something that is missing.'],
    ['spending from income', (s) => (s.transactions[1].categoryId = 'c-salary'), 'A transaction refers to something that is missing.'],
    ['a missing group', (s) => (s.categories[0].groupId = 'gone'), 'A category belongs to a missing group.'],
    ['a bad rule frequency', (s) => (s.recurring[0].frequency.day = 32), 'Recurring rules #1 in the save is damaged.'],
    ['a rule ending before it starts', (s) => (s.recurring[1].end = '2025-01-01'), 'Recurring rules #2 in the save is damaged.'],
    ['a goal on income', (s) => (s.goals[0].categoryId = 'c-salary'), 'A goal refers to a missing category.'],
    ['an assignment to nothing', (s) => (s.assignments['2026-01'].gone = 5), 'An assignment refers to a missing category.'],
    ['a bad month key', (s) => (s.assignments['2026-13'] = { 'c-rent': 5 }), 'The save is missing required fields.'],
    ['an unknown currency', (s) => (s.settings.currency = 'XXX'), 'The save is missing required fields.'],
    ['no account list', (s) => delete s.accounts, 'The save has no accounts list.'],
  ])('rejects %s', (_, change, error) => {
    expect(tamper(change)).toEqual({ ok: false, error });
  });

  it('rejects text that is not a save', () => {
    expect(decodeLedger('nope')).toEqual({ ok: false, error: 'The save is not valid JSON.' });
    expect(decodeLedger('[]')).toEqual({ ok: false, error: 'The save has an unexpected shape.' });
  });
});

describe('repository', () => {
  it('starts empty, saves and loads', async () => {
    const memory = memoryStore();
    const repository = createLedgerRepository(memory.store);
    expect(await repository.load()).toEqual({ status: 'ready', data: EMPTY_LEDGER });
    await repository.save(fullLedger());
    expect(await createLedgerRepository(memory.store).load()).toEqual({ status: 'ready', data: fullLedger() });
  });

  it('reports a damaged save and sets it aside when starting over', async () => {
    const memory = memoryStore({ [SAVE_KEY]: '{"version":1}' });
    const repository = createLedgerRepository(memory.store);
    const result = await repository.load();
    expect(result).toEqual({ status: 'damaged', error: 'The save has no accounts list.', raw: '{"version":1}' });
    expect(await repository.reset('{"version":1}')).toEqual(EMPTY_LEDGER);
    expect(memory.values.get(DAMAGED_KEY)).toBe('{"version":1}');
    expect(JSON.parse(memory.values.get(SAVE_KEY)!).version).toBe(SAVE_VERSION);
  });

  it('reports storage failures without touching anything', async () => {
    const broken: KeyValueStore = {
      getItem: async () => {
        throw new Error('disk gone');
      },
      setItem: async () => {},
    };
    expect(await createLedgerRepository(broken).load()).toEqual({ status: 'unavailable', error: 'Error: disk gone' });
  });

  it('writes in order even when a slower write was started first', async () => {
    const written: string[] = [];
    let calls = 0;
    // The first write takes a while; the second would land first if writes overlapped.
    const slow: KeyValueStore = {
      getItem: async () => null,
      setItem: async (_, value) => {
        if (calls++ === 0) await new Promise((resolve) => setTimeout(resolve, 20));
        written.push(value);
      },
    };
    const repository = createLedgerRepository(slow);
    await Promise.all([repository.save(EMPTY_LEDGER), repository.save(fullLedger())]);
    expect(written.map((raw) => JSON.parse(raw).settings.currency)).toEqual(['USD', 'EUR']);
  });
});

describe('upgrading older saves', () => {
  /** A save exactly as stage 1 (version 1) wrote it: no rules, debts or imports. */
  function stage1Save(): string {
    const { rules, debts, rates, reconciliations, planned, forecast, importProfiles, imports, ...rest } = JSON.parse(encodeLedger(fullLedger()));
    expect([rules, debts, rates, reconciliations, planned, importProfiles, imports]).toEqual([[], [], [], [], [], [], []]);
    expect(forecast).toEqual({ thresholds: {}, budgetSpending: true });
    return JSON.stringify({ ...rest, version: 1 });
  }

  it('reads a version 1 save with empty rules and imports', () => {
    expect(decodeLedger(stage1Save())).toEqual({ ok: true, version: 1, data: fullLedger() });
  });

  it('keeps the original before the upgraded save can replace it', async () => {
    const raw = stage1Save();
    const memory = memoryStore({ [SAVE_KEY]: raw });
    const repository = createLedgerRepository(memory.store);
    expect(await repository.load()).toEqual({ status: 'ready', data: fullLedger() });
    expect(memory.values.get(OLD_VERSION_KEY(1))).toBe(raw);
    await repository.save(fullLedger());
    expect(JSON.parse(memory.values.get(SAVE_KEY)!).version).toBe(SAVE_VERSION);
  });
});

describe('stage 3 lists', () => {
  function stage3Ledger(): Ledger {
    return {
      ...fullLedger(),
      targets: [
        { categoryId: 'c-groceries', kind: 'monthly', amount: 40000 },
        { categoryId: 'c-household', kind: 'refill', amount: 10000 },
        { categoryId: 'c-insurance', kind: 'periodic', amount: 120000, everyMonths: 12, dueMonth: '2026-11' },
      ],
      people: [
        { id: 'p1', name: 'Ana', archived: false },
        { id: 'p2', name: 'Ben', archived: true },
      ],
      shared: [
        { id: 's1', kind: 'expense', date: '2026-01-05', description: 'Dinner', paidBy: 'me', amount: 9000, shares: [{ personId: 'me', amount: 4500 }, { personId: 'p1', amount: 4500 }], group: 'Flat' },
        { id: 's2', kind: 'settlement', date: '2026-01-09', description: '', paidBy: 'p1', amount: 4500, shares: [{ personId: 'me', amount: 4500 }] },
      ],
      holdings: [
        { id: 'h1', name: 'World index', symbol: 'VWRL', assetClass: 'funds', targetBps: 8000 },
        { id: 'h2', name: 'Bitcoin', symbol: '', assetClass: 'crypto' },
      ],
      trades: [
        { id: 'tr1', holdingId: 'h1', date: '2026-01-10', kind: 'buy', quantity: 2_500_000, amount: 25000, fee: 100 },
        { id: 'tr2', holdingId: 'h1', date: '2026-01-20', kind: 'sell', quantity: 1_000_000, amount: 11000, fee: 0 },
        { id: 'tr3', holdingId: 'h1', date: '2026-01-25', kind: 'dividend', quantity: 0, amount: 120, fee: 0 },
      ],
      quotes: [{ id: 'q1', holdingId: 'h1', date: '2026-01-31', price: 10500 }],
    };
  }

  const tamper3 = (change: (save: Record<string, any>) => void) => {
    const save = JSON.parse(encodeLedger(stage3Ledger()));
    change(save);
    return decodeLedger(JSON.stringify(save));
  };

  it('round-trips targets, shared costs and investments', () => {
    expect(decodeLedger(encodeLedger(stage3Ledger()))).toEqual({ ok: true, version: SAVE_VERSION, data: stage3Ledger() });
  });

  it('reads a version 2 save with no targets or shared costs', () => {
    const { targets, people, shared, holdings, trades, quotes, ...rest } = JSON.parse(encodeLedger(stage3Ledger()));
    expect([targets, people, shared, holdings, trades, quotes].map((list) => list.length)).toEqual([3, 2, 2, 2, 3, 1]);
    expect(decodeLedger(JSON.stringify({ ...rest, version: 2 }))).toEqual({ ok: true, version: 2, data: { ...stage3Ledger(), targets: [], people: [], shared: [], holdings: [], trades: [], quotes: [] } });
  });

  it.each<[string, (save: Record<string, any>) => void, string]>([
    ['two targets for one envelope', (s) => (s.targets[1].categoryId = 'c-groceries'), 'The save has duplicate targets.'],
    ['a target on income', (s) => (s.targets[0].categoryId = 'c-salary'), 'A target refers to a missing category.'],
    ['a target on nothing', (s) => (s.targets[0].categoryId = 'gone'), 'A target refers to a missing category.'],
    ['a zero target', (s) => (s.targets[0].amount = 0), 'Targets #1 in the save is damaged.'],
    ['a bill repeating every 0 months', (s) => (s.targets[2].everyMonths = 0), 'Targets #3 in the save is damaged.'],
    ['a bill without a due month', (s) => delete s.targets[2].dueMonth, 'Targets #3 in the save is damaged.'],
    ['an unknown kind', (s) => (s.targets[0].kind = 'weekly'), 'Targets #1 in the save is damaged.'],
    ['a share for a missing person', (s) => (s.shared[0].shares[1].personId = 'p9'), 'A shared cost refers to a missing person.'],
    ['a missing payer', (s) => (s.shared[1].paidBy = 'p9'), 'A shared cost refers to a missing person.'],
    ['shares that do not add up', (s) => (s.shared[0].shares[0].amount = 4000), 'Shared costs #1 in the save is damaged.'],
    ['a person paying themselves back', (s) => (s.shared[1].paidBy = 'me'), 'Shared costs #2 in the save is damaged.'],
    ['a person called me', (s) => (s.people[0].id = 'me'), 'A person uses a reserved id.'],
    ['an empty group', (s) => (s.shared[0].group = ''), 'Shared costs #1 in the save is damaged.'],
    ['a trade for a missing holding', (s) => (s.trades[0].holdingId = 'h9'), 'A trade or price refers to a missing holding.'],
    ['a price for a missing holding', (s) => (s.quotes[0].holdingId = 'h9'), 'A trade or price refers to a missing holding.'],
    ['selling more than was bought', (s) => (s.trades[1].quantity = 3_000_000), 'A holding sells more units than it held.'],
    ['a dividend with units', (s) => (s.trades[2].quantity = 5), 'Trades #3 in the save is damaged.'],
    ['a buy without units', (s) => (s.trades[0].quantity = 0), 'Trades #1 in the save is damaged.'],
    ['a negative fee', (s) => (s.trades[0].fee = -1), 'Trades #1 in the save is damaged.'],
    ['an unknown asset class', (s) => (s.holdings[0].assetClass = 'art'), 'Holdings #1 in the save is damaged.'],
    ['targets over 100%', (s) => (s.holdings[1].targetBps = 2500), 'The holdings’ targets add up to more than 100%.'],
    ['a zero price', (s) => (s.quotes[0].price = 0), 'Prices #1 in the save is damaged.'],
  ])('rejects %s', (_, change, error) => {
    expect(tamper3(change)).toEqual({ ok: false, error });
  });
});
