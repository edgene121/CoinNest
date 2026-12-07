import { Ledger } from '../../src/domain/model';
import {
  ME,
  SharedDraft,
  activityWith,
  addPerson,
  addShared,
  deletePerson,
  deletePersonError,
  deleteShared,
  editShared,
  myShareTotal,
  netPositions,
  pairwiseWithMe,
  personError,
  personName,
  recordSettlement,
  renamePerson,
  setPersonArchived,
  settleUp,
  sharedError,
  sharedGroups,
  splitByWeights,
  splitEqually,
  splitWithFixed,
} from '../../src/domain/shared';
import { makeLedger, seededRandom } from '../helpers';

function withPeople(): Ledger {
  let ledger = makeLedger();
  ledger = addPerson(ledger, 'Ana', 'ana');
  ledger = addPerson(ledger, 'Ben', 'ben');
  return addPerson(ledger, 'Caro', 'caro');
}

const cost = (paidBy: string, amount: number, people: string[], extra: Partial<SharedDraft> = {}): SharedDraft => ({
  kind: 'expense',
  date: '2026-03-01',
  description: 'Groceries',
  paidBy,
  amount,
  shares: splitEqually(amount, people),
  ...extra,
});

describe('people', () => {
  it('adds, renames, archives and deletes people', () => {
    let ledger = withPeople();
    expect(ledger.people.map((person) => person.name)).toEqual(['Ana', 'Ben', 'Caro']);
    ledger = renamePerson(ledger, 'ana', '  Anabel ');
    expect(personName(ledger, 'ana')).toBe('Anabel');
    expect(personName(ledger, ME)).toBe('You');
    ledger = setPersonArchived(ledger, 'ben', true);
    expect(ledger.people[1].archived).toBe(true);
    ledger = deletePerson(ledger, 'caro');
    expect(ledger.people.map((person) => person.id)).toEqual(['ana', 'ben']);
  });

  it('refuses empty, duplicate and reserved names', () => {
    const ledger = withPeople();
    expect(personError(ledger, ' ')).toBe('Give the person a name.');
    expect(personError(ledger, 'ana')).toBe('Someone already has that name.');
    expect(personError(ledger, 'Ana', 'ana')).toBeNull();
    expect(personError(ledger, 'Me')).toBe('That name stands for you; choose another.');
    expect(() => addPerson(ledger, 'Dan', ME)).toThrow('reserved');
  });

  it('keeps people with history and unsettled balances', () => {
    const ledger = addShared(withPeople(), cost(ME, 1000, [ME, 'ana']), 's1');
    expect(deletePersonError(ledger, 'ana')).toBe('This person has shared costs. Archive them instead.');
    expect(deletePersonError(ledger, 'ben')).toBeNull();
    expect(() => setPersonArchived(ledger, 'ana', true)).toThrow('Settle up before archiving.');
    const settled = recordSettlement(ledger, 'ana', ME, 500, '2026-03-02', 's2');
    expect(setPersonArchived(settled, 'ana', true).people[0].archived).toBe(true);
  });
});

describe('dividing a cost', () => {
  it('splits evenly, giving leftover cents to the first people', () => {
    expect(splitEqually(1000, [ME, 'ana', 'ben'])).toEqual([
      { personId: ME, amount: 334 },
      { personId: 'ana', amount: 333 },
      { personId: 'ben', amount: 333 },
    ]);
    expect(splitEqually(0, ['ana'])).toEqual([{ personId: 'ana', amount: 0 }]);
  });

  it('splits by weights and drops zero weights', () => {
    expect(splitByWeights(9000, [{ personId: ME, weight: 2 }, { personId: 'ana', weight: 1 }, { personId: 'ben', weight: 0 }])).toEqual([
      { personId: ME, amount: 6000 },
      { personId: 'ana', amount: 3000 },
    ]);
    expect(() => splitByWeights(100, [{ personId: ME, weight: 1.5 }])).toThrow();
  });

  it('takes fixed amounts first and splits the rest', () => {
    expect(splitWithFixed(10000, [{ personId: 'ana', amount: 4000 }], [ME, 'ben'])).toEqual({
      ok: true,
      shares: [
        { personId: 'ana', amount: 4000 },
        { personId: ME, amount: 3000 },
        { personId: 'ben', amount: 3000 },
      ],
    });
    expect(splitWithFixed(1000, [{ personId: 'ana', amount: 1200 }], [ME])).toEqual({ ok: false, error: 'The amounts entered add up to more than the total.' });
    expect(splitWithFixed(1000, [{ personId: 'ana', amount: 600 }], [])).toEqual({ ok: false, error: 'The amounts entered must add up to the total.' });
    expect(splitWithFixed(1000, [{ personId: 'ana', amount: 1000 }], [ME])).toEqual({ ok: true, shares: [{ personId: 'ana', amount: 1000 }] });
  });
});

describe('entries', () => {
  it('checks a cost before saving it', () => {
    const ledger = withPeople();
    expect(sharedError(ledger, cost(ME, 1000, [ME, 'ana']))).toBeNull();
    expect(sharedError(ledger, cost(ME, 1000, [ME, 'ana'], { description: ' ' }))).toBe('Say what it was for.');
    expect(sharedError(ledger, cost(ME, 1000, [ME, 'ana'], { date: '2026-02-30' }))).toBe('Enter the date as YYYY-MM-DD.');
    expect(sharedError(ledger, cost('zed', 1000, [ME, 'ana']))).toBe('Choose who paid.');
    expect(sharedError(ledger, cost(ME, 1000, [ME, 'zed']))).toBe('Someone sharing the cost is missing.');
    expect(sharedError(ledger, cost(ME, 1000, [ME]))).toBe('Add someone else to share it with.');
    expect(sharedError(ledger, { ...cost(ME, 1000, [ME, 'ana']), amount: 999 })).toBe('The shares must add up to the amount.');
    expect(sharedError(ledger, { ...cost(ME, 1000, []) })).toBe('Choose who shares the cost.');
    const twice = { ...cost(ME, 1000, ['ana']), shares: [{ personId: 'ana', amount: 500 }, { personId: 'ana', amount: 500 }] };
    expect(sharedError(ledger, twice)).toBe('Each person can have only one share.');
    const settlement: SharedDraft = { kind: 'settlement', date: '2026-03-01', description: '', paidBy: 'ana', amount: 10, shares: [{ personId: 'ana', amount: 10 }] };
    expect(sharedError(ledger, settlement)).toBe('Someone cannot pay themselves back.');
  });

  it('adds, edits and deletes entries, trimming the group', () => {
    let ledger = addShared(withPeople(), cost(ME, 1000, [ME, 'ana'], { group: ' Trip ' }), 's1');
    expect(ledger.shared[0]).toMatchObject({ id: 's1', group: 'Trip' });
    ledger = editShared(ledger, 's1', cost(ME, 2000, [ME, 'ana'], { group: '' }));
    expect(ledger.shared[0]).not.toHaveProperty('group');
    expect(ledger.shared[0].amount).toBe(2000);
    expect(deleteShared(ledger, 's1').shared).toEqual([]);
  });
});

describe('balances', () => {
  it('nets what each person and I owe each other', () => {
    let ledger = withPeople();
    ledger = addShared(ledger, cost(ME, 9000, [ME, 'ana', 'ben']), 's1'); // ana and ben each owe me 30
    ledger = addShared(ledger, cost('ana', 4000, [ME, 'ana']), 's2'); // I owe ana 20
    ledger = addShared(ledger, cost('ben', 6000, ['ben', 'caro']), 's3'); // between ben and caro only
    const pairs = pairwiseWithMe(ledger);
    expect(pairs.get('ana')).toBe(1000);
    expect(pairs.get('ben')).toBe(3000);
    expect(pairs.has('caro')).toBe(false);

    ledger = recordSettlement(ledger, 'ben', ME, 3000, '2026-03-04', 's4');
    expect(pairwiseWithMe(ledger).has('ben')).toBe(false);
    expect(activityWith(ledger, 'ben').map((row) => [row.entry.id, row.effect])).toEqual([
      ['s4', -3000],
      ['s1', 3000],
    ]);
  });

  it('can be limited to one group', () => {
    let ledger = withPeople();
    ledger = addShared(ledger, cost(ME, 2000, [ME, 'ana'], { group: 'Flat', date: '2026-01-01' }), 's1');
    ledger = addShared(ledger, cost(ME, 6000, [ME, 'ana'], { group: 'Trip', date: '2026-02-01' }), 's2');
    expect(pairwiseWithMe(ledger, 'Flat').get('ana')).toBe(1000);
    expect(netPositions(ledger, 'Trip')).toEqual(new Map([[ME, 3000], ['ana', -3000]]));
    expect(sharedGroups(ledger)).toEqual(['Trip', 'Flat']);
  });

  it('settles a group with few payments', () => {
    let ledger = withPeople();
    ledger = addShared(ledger, cost(ME, 12000, [ME, 'ana', 'ben', 'caro']), 's1');
    ledger = addShared(ledger, cost('ana', 4000, [ME, 'ana', 'ben', 'caro']), 's2');
    const positions = netPositions(ledger);
    // I paid 120 and owe 40: +80. Ana paid 40 and owes 40: 0. Ben and Caro owe 40 each.
    expect(positions).toEqual(new Map([[ME, 8000], ['ben', -4000], ['caro', -4000]]));
    expect(settleUp(positions)).toEqual([
      { from: 'ben', to: ME, amount: 4000 },
      { from: 'caro', to: ME, amount: 4000 },
    ]);
  });

  it('always squares random groups in fewer payments than people', () => {
    const random = seededRandom(21);
    const everyone = [ME, 'a', 'b', 'c', 'd', 'e'];
    for (let round = 0; round < 50; round++) {
      let ledger: Ledger = { ...makeLedger(), people: everyone.slice(1).map((id) => ({ id, name: id, archived: false })) };
      const count = random.int(1, 8);
      for (let index = 0; index < count; index++) {
        const sharers = everyone.filter(() => random.next() < 0.6);
        if (sharers.length === 0) sharers.push('a');
        const paidBy = random.pick(everyone);
        if (sharers.every((id) => id === paidBy)) sharers.push(paidBy === 'a' ? 'b' : 'a');
        ledger = addShared(ledger, cost(paidBy, random.int(100, 50_000), sharers), `s${index}`);
      }
      const positions = netPositions(ledger);
      expect([...positions.values()].reduce((sum, amount) => sum + amount, 0)).toBe(0);
      const payments = settleUp(positions);
      expect(payments.length).toBeLessThanOrEqual(Math.max(0, positions.size - 1));
      for (const payment of payments) ledger = recordSettlement(ledger, payment.from, payment.to, payment.amount, '2026-04-01', `p${payments.indexOf(payment)}`);
      expect(netPositions(ledger).size).toBe(0);
    }
  });

  it('adds up my own share of costs in a period', () => {
    let ledger = withPeople();
    ledger = addShared(ledger, cost(ME, 9000, [ME, 'ana', 'ben'], { date: '2026-03-01' }), 's1');
    ledger = addShared(ledger, cost('ana', 4000, [ME, 'ana'], { date: '2026-03-20' }), 's2');
    ledger = addShared(ledger, cost('ana', 4000, [ME, 'ana'], { date: '2026-04-02' }), 's3');
    ledger = recordSettlement(ledger, ME, 'ana', 1000, '2026-03-21', 's4');
    expect(myShareTotal(ledger, '2026-03-01', '2026-03-31')).toBe(5000);
  });
});
