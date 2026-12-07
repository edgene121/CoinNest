import { attach, attachmentError, detach, formatSize, mimeTypeFor, missingReceipts } from '../../src/domain/attachments';
import { computeBudget } from '../../src/domain/budget';
import { baseView } from '../../src/domain/currency/convert';
import { parseRate } from '../../src/domain/currency/rates';
import { TransactionDraft, addTransaction, categoryInUse, deleteCategory, editTransaction } from '../../src/domain/ledger';
import { Split, Transaction } from '../../src/domain/model';
import { generateDue } from '../../src/domain/recurring';
import { cashFlow, spendingByCategory } from '../../src/domain/reports';
import { categoryParts, rescaleSplits, splitsError, tidySplits, unallocated } from '../../src/domain/splits';
import {
  allTags,
  deleteTag,
  normalizeTag,
  parseTags,
  renameTag,
  tagBreakdown,
  tagSuggestions,
  tagsError,
  totalsByTag,
} from '../../src/domain/tags';
import { filterTransactions, transactionError } from '../../src/domain/transactions';
import { SAVE_VERSION, decodeLedger, encodeLedger } from '../../src/storage/codec';
import { expense, income, makeLedger } from '../helpers';

const split = (categoryId: string, amount: number, note = ''): Split => ({ categoryId, amount, note });
const receipt: TransactionDraft = {
  kind: 'expense',
  date: '2026-03-02',
  amount: 10_000,
  accountId: 'bank',
  splits: [split('c-groceries', 7000), split('c-household', 3000, 'bulbs')],
  payee: 'Hypermarket',
  note: '',
};

describe('splits', () => {
  it('lists the parts a transaction counts in', () => {
    expect(categoryParts({ kind: 'expense', amount: 500, categoryId: 'c-rent' })).toEqual([{ categoryId: 'c-rent', amount: 500 }]);
    expect(categoryParts({ kind: 'expense', amount: 10_000, splits: receipt.splits })).toEqual([
      { categoryId: 'c-groceries', amount: 7000 },
      { categoryId: 'c-household', amount: 3000 },
    ]);
    expect(categoryParts({ kind: 'transfer', amount: 5 })).toEqual([]);
  });

  it.each<[Split[], string]>([
    [[split('c-groceries', 10_000)], 'A split needs at least two parts.'],
    [[split('c-groceries', 7000), split('c-household', 2000)], 'The parts add up to 9000 but the transaction is 10000 (in minor units).'],
    [[split('c-groceries', 10_000), split('c-household', 0)], 'Part 2 needs an amount above zero.'],
    [[split('c-groceries', 5000), split('gone', 5000)], 'Choose a category for part 2.'],
    [[split('c-salary', 5000), split('c-household', 5000)], 'Part 1 is spending, so it needs a spending category.'],
  ])('rejects %j', (splits, error) => {
    expect(splitsError(makeLedger(), 'expense', 10_000, splits)).toBe(error);
  });

  it('lets income be split between income and refunds', () => {
    expect(splitsError(makeLedger(), 'income', 10_000, [split('c-salary', 9000), split('c-dining', 1000)])).toBeNull();
    expect(splitsError(makeLedger(), 'transfer', 10_000, receipt.splits!)).toBe('Transfers cannot be split.');
  });

  it('rescales, merges and measures what is left', () => {
    expect(rescaleSplits([split('a', 1), split('b', 1), split('c', 1)], 100).map((item) => item.amount)).toEqual([34, 33, 33]);
    expect(unallocated(10_000, [split('a', 2500)])).toBe(7500);
    expect(tidySplits({ splits: [split('a', 1, ''), split('b', 2), split('a', 3, 'x')] })).toEqual({ splits: [split('a', 4, 'x'), split('b', 2)] });
    expect(tidySplits({ splits: [split('a', 1), split('a', 2)] })).toEqual({ categoryId: 'a' });
  });

  it('counts each part in the budget, the reports and the search', () => {
    const ledger = addTransaction(makeLedger({ transactions: [income('2026-03-01', 500_000)] }), receipt, 's1');
    const budget = computeBudget(ledger, '2026-03');
    const activity = (id: string) => budget.envelopes.find((envelope) => envelope.categoryId === id)!.activity;
    expect([activity('c-groceries'), activity('c-household')]).toEqual([-7000, -3000]);
    expect(spendingByCategory(ledger, '2026-03').map((row) => [row.categoryId, row.spent])).toEqual([
      ['c-groceries', 7000],
      ['c-household', 3000],
    ]);
    expect(cashFlow(ledger, '2026-03', '2026-03')[0]).toMatchObject({ income: 500_000, spending: 10_000 });
    expect(filterTransactions(ledger, { categoryId: 'c-household' }).map((t) => t.id)).toEqual(['s1']);
    expect(filterTransactions(ledger, { text: 'bulbs' }).map((t) => t.id)).toEqual(['s1']);
  });

  it('splits an income between salary and a refund', () => {
    const ledger = addTransaction(
      makeLedger(),
      { ...receipt, kind: 'income', splits: [split('c-salary', 9000), split('c-dining', 1000)] },
      's1',
    );
    const budget = computeBudget(ledger, '2026-03');
    expect(budget.income).toBe(9000);
    expect(budget.envelopes.find((envelope) => envelope.categoryId === 'c-dining')!.activity).toBe(1000);
  });

  it('normalizes splits when saving', () => {
    const merged = addTransaction(makeLedger(), { ...receipt, splits: [split('c-groceries', 4000), split('c-groceries', 6000, ' x ')] }, 's1');
    expect(merged.transactions[0]).toMatchObject({ categoryId: 'c-groceries' });
    expect(merged.transactions[0]).not.toHaveProperty('splits');
    expect(transactionError(makeLedger(), { ...receipt, categoryId: 'c-rent' })).toBe('A split transaction takes its categories from its parts.');
  });

  it('moves parts when a category is merged away', () => {
    let ledger = addTransaction(makeLedger(), receipt, 's1');
    expect(categoryInUse(ledger, 'c-household')).toBe(true);
    ledger = deleteCategory(ledger, 'c-household', 'c-groceries');
    expect(ledger.transactions[0]).toMatchObject({ categoryId: 'c-groceries', amount: 10_000 });
  });

  it('converts split parts so they still add up', () => {
    const ledger = makeLedger({ rates: [{ id: 'r', date: '2026-01-01', from: 'EUR', to: 'USD', rate: parseRate('1.115')! }] });
    ledger.accounts.push({ id: 'euro', name: 'Euro', kind: 'bank', openingBalance: 0, openedOn: '2026-01-01', closed: false, currency: 'EUR' });
    const added = addTransaction(ledger, { ...receipt, accountId: 'euro', amount: 1000, splits: [split('c-groceries', 333), split('c-household', 667)] }, 's1');
    const converted = baseView(added).ledger.transactions[0];
    expect(converted.amount).toBe(1115);
    expect(converted.splits!.reduce((total, part) => total + part.amount, 0)).toBe(1115);
  });

  it('carries splits through recurring rules', () => {
    const rule = { id: 'r', template: { ...receipt, date: undefined }, frequency: { kind: 'weekly' as const, every: 1 }, start: '2026-03-02' };
    delete (rule.template as Partial<TransactionDraft>).date;
    const { created } = generateDue(makeLedger({ recurring: [rule] }), '2026-03-09');
    expect(created.map((t) => t.splits?.length)).toEqual([2, 2]);
  });
});

describe('tags', () => {
  it('normalizes what is typed', () => {
    expect(normalizeTag('#Summer Trip')).toBe('summer-trip');
    expect(normalizeTag('  ##work!! ')).toBe('work');
    expect(normalizeTag('--')).toBeNull();
    expect(normalizeTag('a'.repeat(40))).toHaveLength(30);
    expect(parseTags('trip, #Food  work;trip')).toEqual(['trip', 'food', 'work']);
    expect(tagsError(['ok', 'Bad'])).not.toBeNull();
    expect(tagsError(Array.from({ length: 11 }, (_, index) => `t${index}`))).toBe('Use at most 10 tags.');
  });

  const tagged = () => {
    const t = (base: Transaction, tags: string[]) => ({ ...base, tags });
    return makeLedger({
      transactions: [
        t(expense('2026-07-01', 20_000, 'c-dining'), ['trip', 'family']),
        t(expense('2026-07-02', 5_000, 'c-transport'), ['trip']),
        t(income('2026-07-03', 1_000, 'c-dining'), ['trip']),
        t(expense('2026-08-01', 3_000, 'c-dining'), ['family']),
        expense('2026-07-01', 9_999),
      ],
    });
  };

  it('counts, suggests, renames, merges and deletes tags', () => {
    const ledger = tagged();
    expect(allTags(ledger)).toEqual([
      { tag: 'trip', count: 3 },
      { tag: 'family', count: 2 },
    ]);
    expect(tagSuggestions(ledger, 'f', [])).toEqual(['family']);
    expect(tagSuggestions(ledger, '', ['trip'])).toEqual(['family']);
    const merged = renameTag(ledger, 'family', 'Trip');
    expect(merged.transactions[0].tags).toEqual(['trip']);
    expect(allTags(merged)).toEqual([{ tag: 'trip', count: 4 }]);
    const removed = deleteTag(ledger, 'trip');
    expect(removed.transactions[1]).not.toHaveProperty('tags');
    expect(removed.transactions[0].tags).toEqual(['family']);
    expect(() => renameTag(ledger, 'trip', '!!')).toThrow();
  });

  it('totals spending per tag, net of refunds', () => {
    expect(totalsByTag(tagged(), '2026-07-01', '2026-07-31')).toEqual([
      { tag: 'trip', spent: 24_000, income: 0, count: 3 },
      { tag: 'family', spent: 20_000, income: 0, count: 1 },
    ]);
    expect(tagBreakdown(tagged(), 'trip', '2026-07-01', '2026-07-31')).toEqual([
      { categoryId: 'c-dining', spent: 19_000, share: 7917 },
      { categoryId: 'c-transport', spent: 5_000, share: 2083 },
    ]);
  });

  it('filters by tag and finds tags by text', () => {
    const ledger = tagged();
    expect(filterTransactions(ledger, { tag: 'family' })).toHaveLength(2);
    expect(filterTransactions(ledger, { text: '#fam' })).toHaveLength(2);
  });

  it('normalizes tags on save and keeps none when empty', () => {
    const ledger = addTransaction(makeLedger(), { ...receipt, tags: ['#Home', 'home', ' '] }, 'x');
    expect(ledger.transactions[0].tags).toEqual(['home']);
    expect(addTransaction(makeLedger(), { ...receipt, tags: [] }, 'y').transactions[0]).not.toHaveProperty('tags');
  });
});

describe('attachments', () => {
  it('guesses types and formats sizes', () => {
    expect(mimeTypeFor('receipt.JPG')).toBe('image/jpeg');
    expect(mimeTypeFor('invoice.pdf')).toBe('application/pdf');
    expect(mimeTypeFor('noextension')).toBe('application/octet-stream');
    expect(formatSize(512)).toBe('512 B');
    expect(formatSize(830 * 1024)).toBe('830 KB');
    expect(formatSize(2.4 * 1024 * 1024)).toBe('2.4 MB');
  });

  it('validates details', () => {
    const ok = { name: 'r.jpg', mimeType: 'image/jpeg', addedOn: '2026-03-01' };
    expect(attachmentError(ok)).toBeNull();
    expect(attachmentError({ ...ok, name: ' ' })).toMatch(/name/);
    expect(attachmentError({ ...ok, mimeType: 'jpeg' })).toBe('Unknown file type.');
    expect(attachmentError({ ...ok, size: 200 * 1024 * 1024 })).toMatch(/too large/);
    expect(attachmentError({ ...ok, uri: 'C:\\photos\\r.jpg' })).toMatch(/link/);
    expect(attachmentError({ ...ok, uri: 'file:///sdcard/r.jpg' })).toBeNull();
  });

  it('attaches, survives edits and detaches', () => {
    let ledger = addTransaction(makeLedger(), receipt, 's1');
    ledger = attach(ledger, 's1', { name: 'receipt.png', uri: 'content://media/42', size: 1000 }, 'a1', '2026-03-03');
    expect(ledger.transactions[0].attachments).toEqual([
      { id: 'a1', name: 'receipt.png', mimeType: 'image/png', size: 1000, uri: 'content://media/42', addedOn: '2026-03-03' },
    ]);
    ledger = editTransaction(ledger, 's1', { ...receipt, payee: 'Market' });
    expect(ledger.transactions[0].attachments).toHaveLength(1);
    expect(missingReceipts(ledger, 1000, '2026-01-01')).toEqual([]);
    ledger = detach(ledger, 's1', 'a1');
    expect(ledger.transactions[0]).not.toHaveProperty('attachments');
    expect(missingReceipts(ledger, 1000, '2026-01-01')).toEqual(['s1']);
    expect(() => attach(ledger, 'nope', { name: 'x.png' }, 'a', '2026-03-03')).toThrow();
  });

  it('saves and loads splits, tags, attachments and status', () => {
    let ledger = addTransaction(makeLedger(), { ...receipt, tags: ['home'] }, 's1');
    ledger = attach(ledger, 's1', { name: 'r.pdf' }, 'a1', '2026-03-03');
    ledger.transactions[0] = { ...ledger.transactions[0], status: 'cleared' };
    expect(decodeLedger(encodeLedger(ledger))).toEqual({ ok: true, version: SAVE_VERSION, data: ledger });
    const broken = JSON.parse(encodeLedger(ledger));
    broken.transactions[0].splits[0].amount = 1;
    expect(decodeLedger(JSON.stringify(broken)).ok).toBe(false);
  });
});
