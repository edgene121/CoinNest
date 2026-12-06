/** Screen-level tests for split transactions, tags, attachments and reconciliation. */
import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { Ledger, Transaction } from '../../src/domain/model';
import { encodeLedger } from '../../src/storage/codec';
import { SAVE_KEY, createLedgerRepository } from '../../src/storage/repository';
import { createLockStore } from '../../src/storage/lockStore';
import { Root } from '../../src/ui/Root';
import { parseBalance } from '../../src/ui/screens/ReconcileScreen';
import { periodRange } from '../../src/ui/screens/TagsScreen';
import { income, makeLedger, memoryStore } from '../helpers';

const settle = () => act(async () => {});
const press = (label: string | RegExp) => fireEvent.press(screen.getByText(label));
const radio = (name: string, index = 0) => fireEvent.press(screen.getAllByRole('radio', { name })[index]);
const tab = (name: string) => fireEvent.press(screen.getByRole('tab', { name }));
const type = (label: string, value: string) => fireEvent.changeText(screen.getByLabelText(label), value);

jest.setTimeout(30_000);

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(new Date(2026, 2, 15, 9, 0));
});
afterEach(() => jest.useRealTimers());

async function start(ledger: Ledger) {
  const memory = memoryStore({ [SAVE_KEY]: encodeLedger(ledger) });
  await render(<Root repository={createLedgerRepository(memory.store)} lockStore={createLockStore(memory.store)} />);
  await settle();
  return (): Ledger => JSON.parse(memory.values.get(SAVE_KEY)!);
}

it('splits a purchase, tags it, notes the receipt and totals the tag', async () => {
  const saved = await start(makeLedger({ transactions: [income('2026-03-01', 500_000)] }));

  await press('Add transaction');
  await type('Amount (USD)', '100');
  await radio('Groceries');
  await press('Split between categories');
  expect(screen.getByLabelText('Part 1 amount').props.value).toBe('100');
  await type('Part 1 amount', '70');
  expect(screen.getByText('30.00 USD still to split.')).toBeOnTheScreen();
  await radio('Household', 1);
  await type('Part 2 amount', '20');
  await press('Save transaction');
  expect(screen.getByText('The parts add up to 9000 but the transaction is 10000 (in minor units).')).toBeOnTheScreen();
  await type('Part 2 amount', '30');
  await type('Part 2 note', 'bulbs');
  expect(screen.getByText('The parts add up to the amount.')).toBeOnTheScreen();
  await type('Payee', 'Hypermarket');
  await type('Tags', 'Home Trip');
  await type('Attachment name', 'receipt.jpg');
  await type('Link (optional)', 'C:\\receipt.jpg');
  await press('Add attachment');
  expect(screen.getByText('The location must be a link such as file:// or https://.')).toBeOnTheScreen();
  await type('Link (optional)', 'content://media/7');
  await press('Add attachment');
  expect(screen.getByText('content://media/7 · added 2026-03-15')).toBeOnTheScreen();
  await press('Save transaction');
  await settle();

  expect(saved().transactions.at(-1)).toMatchObject({
    amount: 10_000,
    splits: [
      { categoryId: 'c-groceries', amount: 7000, note: '' },
      { categoryId: 'c-household', amount: 3000, note: 'bulbs' },
    ],
    tags: ['home', 'trip'],
    attachments: [{ name: 'receipt.jpg', mimeType: 'image/jpeg', uri: 'content://media/7', addedOn: '2026-03-15' }],
  });
  expect(saved().transactions.at(-1)).not.toHaveProperty('categoryId');

  await tab('Activity');
  expect(screen.getByText('Split: Groceries, Household · Checking · #home #trip · 1 attached')).toBeOnTheScreen();

  // The tag suggestions offer known tags while typing.
  await press('Add');
  await type('Tags', 'tr');
  await press('#trip');
  expect(screen.getByLabelText('Tags').props.value).toBe('trip, ');
  await press('Cancel');

  await tab('Plan');
  await press('Tags');
  expect(screen.getByLabelText('#home, $100.00 spent. Show details')).toBeOnTheScreen();
  await fireEvent.press(screen.getByLabelText('#trip, $100.00 spent. Show details'));
  expect(screen.getByText('70%')).toBeOnTheScreen();
  await type('Rename or merge into', 'home');
  await press('Rename');
  expect(screen.queryByLabelText(/#trip/)).toBeNull();
  expect(saved().transactions.at(-1)!.tags).toEqual(['home']);
  await fireEvent.press(screen.getByLabelText('#home, $100.00 spent. Show details'));
  await press('Show transactions');
  expect(screen.getByText('Only #home · 2026-03-01 to 2026-03-31')).toBeOnTheScreen();
  expect(screen.getByText('1 transaction')).toBeOnTheScreen();
});

it('reconciles an account with a hint for the missing transactions', async () => {
  const tx = (id: string, date: string, amount: number, status?: Transaction['status']): Transaction => ({
    id,
    kind: 'expense',
    date,
    amount,
    accountId: 'bank',
    categoryId: 'c-groceries',
    payee: id,
    note: '',
    ...(status ? { status } : {}),
  });
  const saved = await start(
    makeLedger({
      transactions: [
        { ...income('2026-03-01', 100_000), status: 'cleared' },
        tx('Bakery', '2026-03-03', 1_250),
        tx('Fuel', '2026-03-05', 4_100),
        tx('Books', '2026-03-07', 2_750),
      ],
    }),
  );

  await tab('Accounts');
  await press('Reconcile');
  await type('Statement closing balance (USD)', '960');
  expect(screen.getByText('These 2 would make it match: Bakery, Books.')).toBeOnTheScreen();
  expect(screen.getByText('Finish with adjustment')).toBeOnTheScreen();
  await press('Mark these cleared');
  expect(screen.getByText('The cleared balance matches the statement.')).toBeOnTheScreen();
  await fireEvent.press(screen.getByLabelText('Fuel, 2026-03-05. Mark cleared'));
  expect(screen.getByText('Finish with adjustment')).toBeOnTheScreen();
  await fireEvent.press(screen.getByLabelText('Fuel, 2026-03-05. Mark not cleared'));
  await press('Finish reconciling');
  await settle();

  const statuses = Object.fromEntries(saved().transactions.map((t) => [t.payee || 'pay', t.status]));
  expect(statuses).toEqual({ pay: 'reconciled', Bakery: 'reconciled', Fuel: undefined, Books: 'reconciled' });
  expect(saved().reconciliations).toEqual([expect.objectContaining({ accountId: 'bank', date: '2026-03-15', balance: 96_000, count: 3 })]);

  await press('Reconcile');
  expect(screen.getByText('Last reconciled up to 2026-03-15 at $960.00.')).toBeOnTheScreen();
  await type('Statement date (YYYY-MM-DD)', '2026-03-10');
  await type('Statement closing balance (USD)', '0');
  expect(screen.getByText('The account was already reconciled up to 2026-03-15.')).toBeOnTheScreen();
});

it('reads negative statement balances and period ranges', () => {
  const usd = { code: 'USD', symbol: '$', digits: 2 } as never;
  expect(parseBalance('-12.50', usd)).toEqual({ ok: true, amount: -1250 });
  expect(parseBalance('x', usd).ok).toBe(false);
  expect(periodRange('quarter', '2026-03-15')).toEqual({ from: '2026-01-01', to: '2026-03-31' });
  expect(periodRange('all', '2026-03-15').to).toBe('2026-03-31');
});
