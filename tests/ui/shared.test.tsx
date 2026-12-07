/** Screen-level tests for shared costs and settling up. */
import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { Ledger } from '../../src/domain/model';
import { encodeLedger } from '../../src/storage/codec';
import { createLockStore } from '../../src/storage/lockStore';
import { SAVE_KEY, createLedgerRepository } from '../../src/storage/repository';
import { Root } from '../../src/ui/Root';
import { makeLedger, memoryStore } from '../helpers';

const settle = () => act(async () => {});
const press = (label: string | RegExp) => fireEvent.press(screen.getByText(label));
const pressLabel = (label: string | RegExp) => fireEvent.press(screen.getByLabelText(label));
const radio = (name: string) => fireEvent.press(screen.getByRole('radio', { name }));
const checkbox = (name: string) => fireEvent.press(screen.getByRole('checkbox', { name }));
const type = (label: string, value: string) => fireEvent.changeText(screen.getByLabelText(label), value);

jest.setTimeout(30_000);

async function start(ledger: Ledger) {
  const memory = memoryStore({ [SAVE_KEY]: encodeLedger(ledger) });
  await render(<Root repository={createLedgerRepository(memory.store)} lockStore={createLockStore(memory.store)} />);
  await settle();
  await fireEvent.press(screen.getByRole('tab', { name: 'Accounts' }));
  await press('Shared costs');
  return { saved: (): Ledger => JSON.parse(memory.values.get(SAVE_KEY)!) };
}

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(new Date(2026, 2, 15, 9, 0));
});
afterEach(() => jest.useRealTimers());

it('splits costs between flatmates and settles up', async () => {
  const app = await start(makeLedger());
  for (const name of ['Ana', 'Ben']) {
    await type('New person', name);
    await press('Add person');
  }
  await type('New person', 'ana');
  await press('Add person');
  expect(screen.getByText('Someone already has that name.')).toBeOnTheScreen();

  await press('Add shared cost');
  await type('What was it for', 'Groceries');
  await type('Amount (USD)', '100');
  await type('Group (optional)', 'Flat');
  // Split three ways, the extra cent going to the first person.
  expect(screen.getByText('$33.34')).toBeOnTheScreen();
  await press('Save cost');

  await press('Add shared cost');
  await type('What was it for', 'Internet');
  await type('Amount (USD)', '60');
  await type('Group (optional)', 'Flat');
  await radio('Ana');
  await checkbox('Ben');
  await radio('Exact amounts');
  await type('Amount for You (USD)', '40');
  expect(screen.getByText('$20.00')).toBeOnTheScreen();
  await press('Save cost');
  await settle();
  expect(app.saved().shared).toHaveLength(2);

  // Ana owes 33.33 for groceries; I owe her 40 for the internet.
  expect(screen.getByText('You owe Ana $6.67')).toBeOnTheScreen();
  expect(screen.getByText('Ben owes you $33.33')).toBeOnTheScreen();
  expect(screen.getByText('Ben pays You $26.66')).toBeOnTheScreen();
  expect(screen.getByText('Ben pays Ana $6.67')).toBeOnTheScreen();

  await pressLabel(/^Ben: Ben owes you/);
  expect(screen.getAllByText('Groceries')).toHaveLength(2); // in Ben's history and in the recent list
  await pressLabel('Record payment with Ben');
  expect(screen.getAllByText('Settled')).toHaveLength(1);
  await settle();
  expect(app.saved().shared[2]).toMatchObject({ kind: 'settlement', paidBy: expect.stringMatching(/^p-/), amount: 3333 });
});

it('settles a trip group and deletes a payment', async () => {
  const ledger = makeLedger();
  ledger.people = [
    { id: 'ana', name: 'Ana', archived: false },
    { id: 'ben', name: 'Ben', archived: false },
  ];
  ledger.shared = [
    { id: 's1', kind: 'expense', date: '2026-03-01', description: 'Hotel', paidBy: 'ana', amount: 30000, shares: [{ personId: 'me', amount: 10000 }, { personId: 'ana', amount: 10000 }, { personId: 'ben', amount: 10000 }], group: 'Trip' },
    { id: 's2', kind: 'expense', date: '2026-03-02', description: 'Rent', paidBy: 'me', amount: 2000, shares: [{ personId: 'me', amount: 1000 }, { personId: 'ben', amount: 1000 }], group: 'Flat' },
  ];
  const app = await start(ledger);
  await radio('Trip');
  expect(screen.getByText('Settle Trip')).toBeOnTheScreen();
  expect(screen.getByText('Ben pays Ana $100.00')).toBeOnTheScreen();
  expect(screen.getByText('You pay Ana $100.00')).toBeOnTheScreen();
  await pressLabel('Mark paid: Ben pays Ana $100.00');
  await settle();
  expect(app.saved().shared[2]).toMatchObject({ kind: 'settlement', paidBy: 'ben', amount: 10000, group: 'Trip' });

  await pressLabel('Open payment');
  await press('Delete payment');
  await settle();
  expect(app.saved().shared).toHaveLength(2);
});
