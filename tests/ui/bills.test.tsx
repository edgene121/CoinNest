/** Screen-level tests for the bill calendar. */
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

jest.setTimeout(30_000);

async function start(ledger: Ledger) {
  const memory = memoryStore({ [SAVE_KEY]: encodeLedger(ledger) });
  await render(<Root repository={createLedgerRepository(memory.store)} lockStore={createLockStore(memory.store)} />);
  await settle();
  await fireEvent.press(screen.getByRole('tab', { name: 'Plan' }));
  await press('Bill calendar');
}

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(new Date(2026, 2, 15, 9, 0));
});
afterEach(() => jest.useRealTimers());

function billLedger(): Ledger {
  return makeLedger({
    recurring: [
      {
        id: 'rent',
        template: { kind: 'expense', amount: 120_000, accountId: 'bank', categoryId: 'c-rent', payee: 'Landlord', note: '' },
        frequency: { kind: 'monthly', every: 1, day: 1 },
        start: '2026-01-01',
      },
      {
        id: 'pay',
        template: { kind: 'income', amount: 200_000, accountId: 'bank', categoryId: 'c-salary', payee: 'Employer', note: '' },
        frequency: { kind: 'weekly', every: 2 },
        start: '2026-03-06',
      },
      {
        id: 'phone',
        template: { kind: 'expense', amount: 4_500, accountId: 'card', categoryId: 'c-phone', payee: 'PhoneCo', note: '' },
        frequency: { kind: 'monthly', every: 1, day: 20 },
        start: '2026-01-20',
      },
    ],
  });
}

it('shows bills on the calendar, what is due soon and pay periods', async () => {
  await start(billLedger());
  expect(screen.getByLabelText('Sun, Mar 1, 2026: 1 due, -$1,200.00')).toBeOnTheScreen();
  expect(screen.getByLabelText('Mon, Mar 2, 2026: nothing due')).toBeOnTheScreen();

  await pressLabel(/^Fri, Mar 20, 2026/);
  expect(screen.getByText('Fri, Mar 20, 2026')).toBeOnTheScreen();
  expect(screen.getAllByText('PhoneCo').length).toBeGreaterThan(0);
  expect(screen.getByText('Employer')).toBeOnTheScreen();

  expect(screen.getAllByText(/^PhoneCo$/)).toHaveLength(2); // the day and "due soon"
  await radio('3 days');
  expect(screen.getByText('Nothing unpaid is due.')).toBeOnTheScreen();

  expect(screen.getByText('Fri, Mar 20, 2026 to Thu, Apr 2, 2026')).toBeOnTheScreen();
  expect(screen.getByText('Pay $2,000.00 · 2 bills $1,245.00')).toBeOnTheScreen();
  expect(screen.getByText('+$755.00')).toBeOnTheScreen();

  await pressLabel('Next month');
  expect(screen.getByLabelText('Wed, Apr 1, 2026: 1 due, -$1,200.00')).toBeOnTheScreen();
});

it('explains pay periods without recurring income', async () => {
  await start(makeLedger());
  expect(screen.getByText('Add your salary as recurring income to see what is left between paydays.')).toBeOnTheScreen();
  expect(screen.getByText('Nothing unpaid is due.')).toBeOnTheScreen();
});
