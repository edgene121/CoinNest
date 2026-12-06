import { editTransaction } from '../../src/domain/ledger';
import { Transaction } from '../../src/domain/model';
import {
  changesReconciled,
  explainDifference,
  finishReconciliation,
  lastReconciliation,
  reconcileError,
  reconcileState,
  toggleCleared,
} from '../../src/domain/reconcile';
import { filterTransactions } from '../../src/domain/transactions';
import { makeLedger, seededRandom } from '../helpers';

const tx = (id: string, date: string, kind: 'income' | 'expense', amount: number, status?: Transaction['status']): Transaction => ({
  id,
  kind,
  date,
  amount,
  accountId: 'bank',
  categoryId: kind === 'income' ? 'c-salary' : 'c-groceries',
  payee: '',
  note: '',
  ...(status ? { status } : {}),
});

const statement = () => {
  const ledger = makeLedger({
    transactions: [
      tx('pay', '2026-04-01', 'income', 300_000, 'cleared'),
      tx('rent', '2026-04-02', 'expense', 120_000, 'cleared'),
      tx('food', '2026-04-10', 'expense', 4_550),
      tx('fuel', '2026-04-12', 'expense', 6_000),
      tx('late', '2026-05-02', 'expense', 999),
      { id: 'move', kind: 'transfer', date: '2026-04-15', amount: 50_000, accountId: 'bank', toAccountId: 'save', payee: '', note: '' },
    ],
  });
  ledger.accounts[0] = { ...ledger.accounts[0], openingBalance: 10_000 };
  return ledger;
};

describe('reconciliation', () => {
  it('toggles cleared but leaves reconciled alone', () => {
    let ledger = toggleCleared(statement(), 'food');
    expect(ledger.transactions[2].status).toBe('cleared');
    ledger = toggleCleared(ledger, 'food');
    expect(ledger.transactions[2]).not.toHaveProperty('status');
    const locked = makeLedger({ transactions: [tx('x', '2026-04-01', 'expense', 1, 'reconciled')] });
    expect(toggleCleared(locked, 'x')).toBe(locked);
  });

  it('compares the cleared balance with the statement', () => {
    const state = reconcileState(statement(), 'bank', '2026-04-30', 135_450);
    expect(state.clearedBalance).toBe(190_000);
    expect(state.difference).toBe(-54_550);
    expect(state.uncleared.map((t) => t.id)).toEqual(['food', 'fuel', 'move']);
    expect(state.cleared.map((t) => t.id)).toEqual(['pay', 'rent']);
  });

  it('finds which uncleared transactions explain the gap', () => {
    const state = reconcileState(statement(), 'bank', '2026-04-30', 135_450);
    expect(explainDifference(state)!.map((t) => t.id)).toEqual(['food', 'move']);
    expect(explainDifference({ ...state, difference: 0 })).toEqual([]);
    expect(explainDifference({ ...state, difference: -1 })).toBeNull();
  });

  it('prefers the smallest set and agrees with a brute-force search', () => {
    const random = seededRandom(7).next;
    for (let round = 0; round < 20; round++) {
      const transactions = Array.from({ length: 10 }, (_, index) =>
        tx(`t${index}`, `2026-04-${String(index + 1).padStart(2, '0')}`, random() < 0.3 ? 'income' : 'expense', 1 + Math.floor(random() * 50)),
      );
      const target = transactions.filter(() => random() < 0.4).reduce((total, t) => total + (t.kind === 'income' ? t.amount : -t.amount), 0);
      const state = { ...reconcileState(makeLedger({ transactions }), 'bank', '2026-04-30', 0), difference: target };
      let smallest = Infinity;
      for (let mask = 1; mask < 1 << 10; mask++) {
        let total = 0;
        for (let bit = 0; bit < 10; bit++) if (mask & (1 << bit)) total += transactions[bit].kind === 'income' ? transactions[bit].amount : -transactions[bit].amount;
        if (total === target) smallest = Math.min(smallest, mask.toString(2).split('1').length - 1);
      }
      const found = explainDifference(state);
      if (target === 0) expect(found).toEqual([]);
      else {
        expect(found!.length).toBe(smallest);
        expect(found!.reduce((total, t) => total + (t.kind === 'income' ? t.amount : -t.amount), 0)).toBe(target);
      }
    }
  });

  it('refuses to finish while the balances differ', () => {
    expect(() => finishReconciliation(statement(), 'bank', '2026-04-30', 135_450, { id: 'r1' })).toThrow('does not match');
  });

  it('marks cleared transactions reconciled and records the check', () => {
    let ledger = toggleCleared(toggleCleared(statement(), 'food'), 'move');
    ledger = finishReconciliation(ledger, 'bank', '2026-04-30', 135_450, { id: 'r1' });
    expect(ledger.transactions.filter((t) => t.status === 'reconciled').map((t) => t.id)).toEqual(['pay', 'rent', 'food', 'move']);
    expect(ledger.reconciliations).toEqual([{ id: 'r1', accountId: 'bank', date: '2026-04-30', balance: 135_450, count: 4 }]);
    expect(lastReconciliation(ledger, 'bank')?.id).toBe('r1');
    expect(lastReconciliation(ledger, 'save')).toBeUndefined();
    expect(reconcileError(ledger, 'bank', '2026-04-29', 0)).toBe('The account was already reconciled up to 2026-04-30.');
    expect(filterTransactions(ledger, { status: 'reconciled' })).toHaveLength(4);
  });

  it('adds an adjustment for a difference the user accepts', () => {
    const ledger = finishReconciliation(statement(), 'bank', '2026-04-30', 189_000, {
      id: 'r1',
      adjustment: { id: 'adj', categoryId: 'c-household' },
    });
    const adjustment = ledger.transactions.find((t) => t.id === 'adj')!;
    expect(adjustment).toMatchObject({ kind: 'expense', amount: 1000, status: 'reconciled', date: '2026-04-30' });
    expect(ledger.reconciliations[0]).toMatchObject({ adjustmentId: 'adj', count: 3 });
    expect(reconcileState(ledger, 'bank', '2026-04-30', 189_000).difference).toBe(0);
  });

  it('validates the statement', () => {
    expect(reconcileError(statement(), 'nope', '2026-04-30', 0)).toBe('Choose an account.');
    expect(reconcileError(statement(), 'bank', '30/04/2026', 0)).toMatch(/YYYY-MM-DD/);
    expect(reconcileError(statement(), 'bank', '2026-04-30', 1e15)).toMatch(/too large/);
  });

  it('puts reconciled transactions back to cleared when an edit changes their effect', () => {
    const before = tx('x', '2026-04-01', 'expense', 500, 'reconciled');
    expect(changesReconciled(before, { ...before, payee: 'Shop' })).toBe(false);
    expect(changesReconciled(before, { ...before, amount: 501 })).toBe(true);
    const ledger = makeLedger({ transactions: [before] });
    const { id: _id, status: _status, ...draft } = before;
    expect(editTransaction(ledger, 'x', { ...draft, note: 'ok' }).transactions[0].status).toBe('reconciled');
    expect(editTransaction(ledger, 'x', { ...draft, amount: 600 }).transactions[0].status).toBe('cleared');
  });
});
