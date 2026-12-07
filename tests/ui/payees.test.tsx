/** Screen-level tests for the payee list. */
import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { Ledger } from '../../src/domain/model';
import { encodeLedger } from '../../src/storage/codec';
import { createLockStore } from '../../src/storage/lockStore';
import { SAVE_KEY, createLedgerRepository } from '../../src/storage/repository';
import { Root } from '../../src/ui/Root';
import { expense, makeLedger, memoryStore } from '../helpers';

const settle = () => act(async () => {});
const press = (label: string | RegExp) => fireEvent.press(screen.getByText(label));
const pressLabel = (label: string | RegExp) => fireEvent.press(screen.getByLabelText(label));
const radio = (name: string) => fireEvent.press(screen.getByRole('radio', { name }));
const type = (label: string, value: string) => fireEvent.changeText(screen.getByLabelText(label), value);

jest.setTimeout(30_000);

async function start(ledger: Ledger) {
  const memory = memoryStore({ [SAVE_KEY]: encodeLedger(ledger) });
  await render(<Root repository={createLedgerRepository(memory.store)} lockStore={createLockStore(memory.store)} />);
  await settle();
  await fireEvent.press(screen.getByRole('tab', { name: 'Plan' }));
  await press('Payees');
  return { saved: (): Ledger => JSON.parse(memory.values.get(SAVE_KEY)!) };
}

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(new Date(2026, 2, 15, 9, 0));
});
afterEach(() => jest.useRealTimers());

function ledger(): Ledger {
  return makeLedger({
    transactions: [
      { ...expense('2026-01-04', 5_000), payee: 'AMZN Mktp' },
      { ...expense('2026-02-04', 7_000, 'c-household'), payee: 'Amazon' },
      { ...expense('2026-02-10', 2_000, 'c-dining'), payee: 'Bistro' },
    ],
  });
}

it('merges two spellings of a payee and recategorizes it', async () => {
  const app = await start(ledger());
  expect(screen.getByText('Amazon')).toBeOnTheScreen();
  await type('Find a payee', 'amzn');
  expect(screen.queryByText('Amazon')).toBeNull();
  await type('Find a payee', '');

  await pressLabel(/^AMZN Mktp, \$50\.00 spent/);
  expect(screen.getByText('Changes 1 transaction. Using another payee’s name merges the two.')).toBeOnTheScreen();
  await type('Rename AMZN Mktp', 'Amazon');
  await press('Rename');
  expect(screen.getByLabelText(/^Amazon, \$120\.00 spent/)).toBeOnTheScreen();
  expect(screen.getByText('2 payments · last Wed, Feb 4, 2026 · Groceries')).toBeOnTheScreen();

  await pressLabel(/^Amazon, /);
  await press('Recategorize');
  expect(screen.getByText('Choose a category.')).toBeOnTheScreen();
  await radio('Household');
  await press('Recategorize');
  await settle();
  expect(app.saved().transactions.map((transaction) => [transaction.payee, transaction.categoryId])).toEqual([
    ['Amazon', 'c-household'],
    ['Amazon', 'c-household'],
    ['Bistro', 'c-dining'],
  ]);
});

it('opens a payee’s transactions in the activity tab', async () => {
  await start(ledger());
  await radio('A to Z');
  await pressLabel(/^Bistro, /);
  await press('Show transactions');
  expect(screen.getByDisplayValue('Bistro')).toBeOnTheScreen();
});
