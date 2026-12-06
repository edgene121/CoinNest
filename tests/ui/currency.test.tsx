/** Screen-level tests for accounts in other currencies and exchange rates. */
import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { Ledger } from '../../src/domain/model';
import { encodeLedger } from '../../src/storage/codec';
import { SAVE_KEY, createLedgerRepository } from '../../src/storage/repository';
import { createLockStore } from '../../src/storage/lockStore';
import { Root } from '../../src/ui/Root';
import { income, makeLedger, memoryStore } from '../helpers';

const settle = () => act(async () => {});
const press = (label: string | RegExp) => fireEvent.press(screen.getByText(label));
const radio = (name: string) => fireEvent.press(screen.getByRole('radio', { name }));
const tab = (name: string) => fireEvent.press(screen.getByRole('tab', { name }));
const type = (label: string, value: string) => fireEvent.changeText(screen.getByLabelText(label), value);

jest.setTimeout(30_000);

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(new Date(2026, 2, 15, 9, 0));
});
afterEach(() => jest.useRealTimers());

it('keeps a euro account, transfers into it and converts once a rate exists', async () => {
  const memory = memoryStore({ [SAVE_KEY]: encodeLedger(makeLedger({ transactions: [income('2026-03-01', 500_000)] })) });
  await render(<Root repository={createLedgerRepository(memory.store)} lockStore={createLockStore(memory.store)} />);
  await settle();
  const saved = (): Ledger => JSON.parse(memory.values.get(SAVE_KEY)!);

  await tab('Accounts');
  await press('Add account');
  await type('Account name', 'Euro account');
  await radio('EUR');
  await type('Opening balance (EUR)', '200');
  await press('Save account');
  expect(screen.getByLabelText('Euro account, €200.00. Show transactions')).toBeOnTheScreen();
  expect(screen.getByText('no rate')).toBeOnTheScreen();
  expect(screen.getByText(/Leaves out balances in EUR/)).toBeOnTheScreen();

  await tab('Budget');
  expect(screen.getByText(/1 amounts in EUR are left/)).toBeOnTheScreen();
  await press('Add rate');
  await type('Valid from (YYYY-MM-DD)', '2026-03-01');
  await type('Rate (USD per EUR)', '1.10');
  await press('Save rate');
  expect(screen.getByText('1 EUR = 1.10 USD')).toBeOnTheScreen();
  await press('Done');
  // $5,000 income plus €200 at 1.10.
  expect(screen.getByLabelText('To be assigned $5,220.00')).toBeOnTheScreen();

  await press('Add transaction');
  await radio('Transfer');
  await type('Amount (USD)', '110');
  // From Checking (the first account) to the euro account in the second list.
  await fireEvent.press(screen.getAllByRole('radio', { name: 'Euro account' })[1]);
  await type('Amount received (EUR)', '100');
  await press('Save transaction');
  await settle();
  expect(saved().transactions.at(-1)).toMatchObject({ kind: 'transfer', amount: 11_000, toAmount: 10_000 });

  await tab('Accounts');
  expect(screen.getByLabelText('Euro account, €300.00. Show transactions')).toBeOnTheScreen();
  expect(screen.getByText('≈ $330.00')).toBeOnTheScreen();
  await fireEvent.press(screen.getByLabelText('Edit Euro account'));
  expect(screen.getByText('Currency: EUR (fixed once the account has transactions)')).toBeOnTheScreen();
});
