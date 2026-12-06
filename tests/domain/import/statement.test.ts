import { readCsv } from '../../../src/domain/import/csv';
import { findDuplicates, payeeSimilarity } from '../../../src/domain/import/duplicates';
import { ColumnMapping, guessMapping, headerSignature, looksLikeHeader, readRow } from '../../../src/domain/import/mapping';
import {
  addRule,
  categorize,
  deleteRule,
  moveRule,
  normalizePayee,
  ruleError,
  suggestRule,
} from '../../../src/domain/import/rules';
import {
  applyImport,
  prepareStatement,
  previewImport,
  remainingFromImport,
  summarizePreview,
  undoImport,
} from '../../../src/domain/import/statement';
import { deleteAccount, deleteCategory } from '../../../src/domain/ledger';
import { findCurrency } from '../../../src/domain/money';
import { expense, makeLedger, transfer } from '../../helpers';

const usd = findCurrency('USD')!;

describe('guessing the mapping', () => {
  it('uses header names', () => {
    const rows = readCsv('Date,Description,Amount,Reference\n2026-01-02,Coffee,-3.50,R1\n').rows;
    expect(guessMapping(rows)).toEqual({
      mapping: {
        hasHeader: true,
        date: 0,
        dateFormat: 'YMD',
        amount: { mode: 'signed', column: 2, invert: false },
        decimal: '.',
        payee: 1,
        notes: [3],
      },
      dateFormats: ['YMD'],
    });
  });

  it('recognizes separate money-out and money-in columns and day-first dates', () => {
    const rows = readCsv('Datum;Text;Debit;Credit\n25.01.2026;Rent;1.200,00;\n26.01.2026;Salary;;3.000,00\n').rows;
    const guess = guessMapping(rows)!;
    expect(guess.mapping).toMatchObject({ date: 0, dateFormat: 'DMY', amount: { mode: 'split', debit: 2, credit: 3 }, decimal: ',', payee: 1 });
  });

  it('works out columns from values when there is no header', () => {
    const rows = readCsv('03/01/2026,"CORNER MARKET 1234",12.00,\n03/02/2026,PAYROLL ACME,,2500.00\n').rows;
    const guess = guessMapping(rows)!;
    expect(guess.mapping.hasHeader).toBe(false);
    expect(guess.mapping).toMatchObject({ date: 0, payee: 1, amount: { mode: 'split', debit: 2, credit: 3 } });
    // 03/01 and 03/02 fit both ways round, so the user is asked.
    expect(guess.dateFormats).toEqual(['DMY', 'MDY']);
  });

  it('pairs an amount with a direction column', () => {
    const rows = readCsv('Date,Payee,Amount,Type\n2026-01-02,Shop,5.00,DR\n2026-01-03,Refund,2.00,CR\n').rows;
    const { mapping } = guessMapping(rows)!;
    expect(mapping.amount).toEqual({ mode: 'direction', column: 2, direction: 3 });
    expect(readRow(rows[1], mapping, 2)).toEqual({ ok: true, row: { date: '2026-01-02', amount: -500, payee: 'Shop', note: '' } });
    expect(readRow(rows[2], mapping, 2)).toMatchObject({ ok: true, row: { amount: 200 } });
  });

  it('gives up without a date column', () => {
    expect(guessMapping(readCsv('a,b\nc,d\n').rows)).toBeNull();
    expect(guessMapping([])).toBeNull();
  });

  it('tells headers from data', () => {
    expect(looksLikeHeader(['Date', 'Amount'])).toBe(true);
    expect(looksLikeHeader(['Booking date', 'Foo', 'Bar'])).toBe(true);
    expect(looksLikeHeader(['2026-01-01', 'Shop', '-5.00'])).toBe(false);
    expect(headerSignature([' Date ', 'Amount  (USD)'])).toBe('date|amount (usd)');
  });
});

describe('reading rows', () => {
  const mapping: ColumnMapping = {
    hasHeader: false,
    date: 0,
    dateFormat: 'DMY',
    amount: { mode: 'signed', column: 2, invert: true },
    decimal: '.',
    payee: 1,
    notes: [3, 4],
  };

  it('inverts card statements where purchases are positive', () => {
    expect(readRow(['01/02/2026', '  Book   shop ', '12.00', 'ref 1', ''], mapping, 2)).toEqual({
      ok: true,
      row: { date: '2026-02-01', amount: -1200, payee: 'Book shop', note: 'ref 1' },
    });
  });

  it('explains rows it cannot read', () => {
    expect(readRow(['31/02/2026', 'x', '1'], mapping, 2)).toEqual({ ok: false, error: 'Unreadable date "31/02/2026".' });
    expect(readRow(['01/02/2026', 'x', 'abc'], mapping, 2)).toEqual({ ok: false, error: 'Unreadable amount.' });
    expect(readRow(['01/02/2026', 'x', '0.00'], mapping, 2)).toEqual({ ok: false, error: 'The amount is zero.' });
  });

  it('takes the direction from split columns even when debits are written negative', () => {
    const split: ColumnMapping = { ...mapping, amount: { mode: 'split', debit: 2, credit: 3 }, notes: [] };
    expect(readRow(['01/02/2026', 'x', '-7.00', ''], split, 2)).toMatchObject({ ok: true, row: { amount: -700 } });
    expect(readRow(['01/02/2026', 'x', '', '7.00'], split, 2)).toMatchObject({ ok: true, row: { amount: 700 } });
  });
});

describe('categorization rules', () => {
  it('normalizes payees to their stable part', () => {
    expect(normalizePayee('AMZN Mktp US*2K4 #8812')).toBe('amzn mktp us');
    expect(normalizePayee('CORNER-MARKET 004512 LONDON')).toBe('corner market london');
    expect(normalizePayee('Café & Co.')).toBe('café & co');
  });

  it('applies the first matching rule, with amount and kind limits and renaming', () => {
    let ledger = makeLedger();
    ledger = addRule(ledger, { payeeContains: 'amzn', maxAmount: 2000, categoryId: 'c-household', renameTo: 'Amazon' }, 'r1');
    ledger = addRule(ledger, { payeeContains: 'amzn', categoryId: 'c-gifts' }, 'r2');
    ledger = addRule(ledger, { payeeContains: 'acme', kind: 'income', categoryId: 'c-salary' }, 'r3');
    const input = { payee: 'AMZN Mktp US*2K4', amount: 1500, kind: 'expense' as const, accountId: 'bank' };
    expect(categorize(ledger, input)).toEqual({ categoryId: 'c-household', payee: 'Amazon', source: 'rule', ruleId: 'r1' });
    expect(categorize(ledger, { ...input, amount: 9000 })).toMatchObject({ categoryId: 'c-gifts', payee: 'AMZN Mktp US*2K4' });
    expect(categorize(ledger, { ...input, payee: 'ACME PAYROLL', kind: 'income' })).toMatchObject({ categoryId: 'c-salary' });
    expect(categorize(ledger, { ...input, payee: 'ACME PAYROLL' })).toBeNull();

    const swapped = moveRule(ledger, 'r2', -1);
    expect(swapped.rules.map((rule) => rule.id)).toEqual(['r2', 'r1', 'r3']);
    expect(moveRule(swapped, 'r2', -1)).toBe(swapped);
    expect(categorize(swapped, input)).toMatchObject({ categoryId: 'c-gifts' });
    expect(deleteRule(swapped, 'r2').rules).toHaveLength(2);
  });

  it('falls back to the category used most often for the payee', () => {
    const ledger = makeLedger({
      transactions: [
        { ...expense('2026-01-01', 500, 'c-dining'), payee: 'Cafe Roma 0012' },
        { ...expense('2026-01-08', 500, 'c-dining'), payee: 'CAFE ROMA 0019' },
        { ...expense('2026-01-09', 500, 'c-groceries'), payee: 'Cafe Roma' },
      ],
    });
    expect(categorize(ledger, { payee: 'Cafe Roma 7777', amount: 400, kind: 'expense', accountId: 'bank' })).toEqual({
      categoryId: 'c-dining',
      payee: 'Cafe Roma 7777',
      source: 'history',
    });
  });

  it('validates rules', () => {
    const ledger = makeLedger();
    expect(ruleError(ledger, { payeeContains: '', categoryId: 'c-rent' })).toMatch(/match everything/);
    expect(ruleError(ledger, { payeeContains: 'x', minAmount: 5, maxAmount: 1, categoryId: 'c-rent' })).toMatch(/smallest/);
    expect(ruleError(ledger, { payeeContains: 'x', categoryId: 'c-salary' })).toMatch(/limited to income/);
    expect(ruleError(ledger, { payeeContains: 'x', kind: 'expense', categoryId: 'c-salary' })).toMatch(/spending category/);
    expect(ruleError(ledger, { payeeContains: 'x', accountId: 'gone', categoryId: 'c-rent' })).toMatch(/account/);
    expect(ruleError(ledger, { payeeContains: '', minAmount: 100, categoryId: 'c-rent' })).toBeNull();
    expect(suggestRule('NETFLIX.COM 12345', 'c-entertainment', 'expense')).toEqual({
      payeeContains: 'netflix com',
      categoryId: 'c-entertainment',
      kind: 'expense',
    });
    expect(suggestRule('#1', 'c-rent', 'expense')).toBeNull();
  });

  it('follows categories and accounts that are merged or deleted', () => {
    let ledger = addRule(makeLedger(), { payeeContains: 'pub', accountId: 'card', categoryId: 'c-dining' }, 'r1');
    ledger = deleteCategory(ledger, 'c-dining', 'c-entertainment');
    expect(ledger.rules[0].categoryId).toBe('c-entertainment');
    expect(deleteAccount(ledger, 'card').rules).toEqual([]);
  });
});

describe('duplicates', () => {
  it('compares payees by shared words', () => {
    expect(payeeSimilarity('Corner Market 1234', 'CORNER MARKET')).toBe(1);
    expect(payeeSimilarity('Corner Market', 'Corner Cafe')).toBeCloseTo(1 / 3);
    expect(payeeSimilarity('', '')).toBe(1);
    expect(payeeSimilarity('A shop', '')).toBe(0);
  });

  it('flags same-day matches as duplicates and near-date ones as possible', () => {
    const existing = [
      { ...expense('2026-02-01', 500), payee: 'Coffee' },
      { ...expense('2026-02-10', 2000), payee: 'Books' },
      transfer('2026-02-12', 10000, 'save', 'bank'),
      { ...expense('2026-02-20', 700, 'c-dining', 'card') },
    ];
    const matches = findDuplicates(existing, 'bank', [
      { date: '2026-02-01', amount: -500, payee: 'COFFEE 1' },
      { date: '2026-02-01', amount: -500, payee: 'COFFEE 2' },
      { date: '2026-02-12', amount: -2000, payee: 'Books' },
      { date: '2026-02-12', amount: 10000, payee: 'From savings' },
      { date: '2026-02-20', amount: -700, payee: '' },
      { date: '2026-02-20', amount: -2000, payee: 'Books' },
    ]);
    expect(matches).toEqual([
      { kind: 'duplicate', transactionId: existing[0].id },
      // Only one coffee was recorded, so the second one is new.
      null,
      { kind: 'possible', transactionId: existing[1].id },
      { kind: 'duplicate', transactionId: existing[2].id },
      // Same amount, but on another account.
      null,
      // The books transaction is already claimed.
      null,
    ]);
  });

  it('lets an exact match win over an earlier near match', () => {
    const recorded = expense('2026-02-03', 500);
    const matches = findDuplicates([recorded], 'bank', [
      { date: '2026-02-01', amount: -500, payee: '' },
      { date: '2026-02-03', amount: -500, payee: '' },
    ]);
    expect(matches).toEqual([null, { kind: 'duplicate', transactionId: recorded.id }]);
  });
});

describe('importing a statement', () => {
  const csv = [
    'Bank of Example – statement',
    'Account,12345678',
    '',
    'Date,Description,Amount,Memo',
    '2026-03-01,ACME PAYROLL,"2,500.00",March',
    '2026-03-02,CORNER MARKET 0042,-45.20,',
    '2026-03-03,Mystery shop,-9.99,',
    '2026-03-04,CORNER MARKET 0042,-12.00,',
    'not a date,x,-1.00,',
  ].join('\n');

  function setup() {
    let ledger = makeLedger({ transactions: [{ ...expense('2026-03-04', 1200), payee: 'Corner Market' }] });
    ledger = addRule(ledger, { payeeContains: 'corner market', categoryId: 'c-groceries', renameTo: 'Corner Market' }, 'r1');
    const prepared = prepareStatement(ledger, readCsv(csv));
    return { ledger, prepared };
  }

  it('finds the table under the preamble and guesses a mapping', () => {
    const { prepared } = setup();
    expect(prepared.header).toEqual(['Date', 'Description', 'Amount', 'Memo']);
    expect(prepared.data).toHaveLength(5);
    expect(prepared.remembered).toBe(false);
    expect(prepared.mapping).toMatchObject({ date: 0, payee: 1, amount: { mode: 'signed', column: 2 }, notes: [3] });
  });

  it('previews every row with a status', () => {
    const { ledger, prepared } = setup();
    const rows = previewImport(ledger, prepared.data, prepared.mapping!, usd, { accountId: 'bank', fallbackIncome: 'c-other-income' });
    expect(rows.map((row) => [row.status, row.categoryId, row.payee, row.selected])).toEqual([
      ['new', 'c-other-income', 'ACME PAYROLL', true],
      ['new', 'c-groceries', 'Corner Market', true],
      ['uncategorized', undefined, 'Mystery shop', false],
      ['duplicate', 'c-groceries', 'Corner Market', false],
      ['error', undefined, undefined, false],
    ]);
    expect(rows[4].error).toBe('Unreadable date "not a date".');
    expect(summarizePreview(rows)).toEqual({
      total: 5,
      selected: 2,
      byStatus: { new: 2, duplicate: 1, possible: 0, uncategorized: 1, error: 1 },
      net: 250000 - 4520,
      from: '2026-03-01',
      to: '2026-03-02',
    });
  });

  it('adds the selected rows as one batch, remembers the layout and can undo it', () => {
    const { ledger, prepared } = setup();
    const rows = previewImport(ledger, prepared.data, prepared.mapping!, usd, { accountId: 'bank', fallbackIncome: 'c-other-income' });
    rows[2] = { ...rows[2], categoryId: 'c-household', selected: true };
    const result = applyImport(ledger, rows, { accountId: 'bank', importId: 'imp1', today: '2026-03-10', header: prepared.header, mapping: prepared.mapping! });
    expect(result.added).toBe(3);
    const added = result.ledger.transactions.filter((transaction) => transaction.importId === 'imp1');
    expect(added.map((t) => [t.kind, t.amount, t.categoryId, t.payee, t.note])).toEqual([
      ['income', 250000, 'c-other-income', 'ACME PAYROLL', 'March'],
      ['expense', 4520, 'c-groceries', 'Corner Market', ''],
      ['expense', 999, 'c-household', 'Mystery shop', ''],
    ]);
    expect(result.ledger.imports).toEqual([{ id: 'imp1', accountId: 'bank', importedOn: '2026-03-10', count: 3 }]);

    // The same layout is recognized next time, and nothing is new any more.
    const again = prepareStatement(result.ledger, readCsv(csv));
    expect(again.remembered).toBe(true);
    const second = previewImport(result.ledger, again.data, again.mapping!, usd, { accountId: 'bank', fallbackIncome: 'c-other-income' });
    expect(second.map((row) => row.status)).toEqual(['duplicate', 'duplicate', 'duplicate', 'duplicate', 'error']);

    expect(remainingFromImport(result.ledger, 'imp1')).toBe(3);
    const undone = undoImport(result.ledger, 'imp1');
    expect(undone.transactions).toEqual(ledger.transactions);
    expect(undone.imports).toEqual([]);
  });

  it('adds nothing when nothing is selected', () => {
    const { ledger, prepared } = setup();
    const result = applyImport(ledger, [], { accountId: 'bank', importId: 'x', today: '2026-03-10', header: prepared.header, mapping: prepared.mapping! });
    expect(result).toEqual({ ledger, added: 0 });
  });

  it('refuses to import into a closed account', () => {
    const { ledger, prepared } = setup();
    const rows = previewImport(ledger, prepared.data, prepared.mapping!, usd, { accountId: 'bank' });
    const closed = { ...ledger, accounts: ledger.accounts.map((account) => ({ ...account, closed: true })) };
    expect(() =>
      applyImport(closed, rows, { accountId: 'bank', importId: 'x', today: '2026-03-10', header: [], mapping: prepared.mapping! }),
    ).toThrow('Row 2: Choose an open account.');
  });
});
