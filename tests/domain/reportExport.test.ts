import { parseCsv } from '../../src/domain/import/csv';
import { dailyCsv, envelopesCsv } from '../../src/domain/insights/export';
import { expense, income, makeLedger } from '../helpers';

function ledger() {
  return makeLedger({
    transactions: [
      income('2026-02-01', 300_000),
      expense('2026-02-03', 1_250),
      expense('2026-02-03', 750, 'c-dining'),
      { ...income('2026-02-10', 500), categoryId: 'c-groceries' },
      expense('2026-03-05', 4_000),
    ],
    assignments: { '2026-02': { 'c-groceries': 10_000 }, '2026-03': { 'c-dining': 2_000 } },
  });
}

describe('daily spending export', () => {
  it('has a row for every day of the month', () => {
    const rows = parseCsv(dailyCsv(ledger(), '2026-02'), ',');
    expect(rows).toHaveLength(29);
    expect(rows[0]).toEqual(['Date', 'Weekday', 'Spent', 'Transactions']);
    expect(rows[1]).toEqual(['2026-02-01', 'Sun', '0.00', '0']);
    expect(rows[3]).toEqual(['2026-02-03', 'Tue', '20.00', '2']);
    // A day with only a refund.
    expect(rows[10]).toEqual(['2026-02-10', 'Tue', '-5.00', '1']);
    expect(rows[28][0]).toBe('2026-02-28');
  });
});

describe('envelope export', () => {
  it('lists every envelope that had anything, month by month since the budget began', () => {
    const rows = parseCsv(envelopesCsv(ledger(), '2025-12', '2026-03'), ',');
    expect(rows).toEqual([
      ['Month', 'Envelope', 'Assigned', 'Spent', 'Available'],
      ['2026-02', 'Groceries', '100.00', '7.50', '92.50'],
      ['2026-02', 'Dining out', '0.00', '7.50', '-7.50'],
      ['2026-03', 'Groceries', '0.00', '40.00', '52.50'],
      ['2026-03', 'Dining out', '20.00', '0.00', '12.50'],
    ]);
  });
});
