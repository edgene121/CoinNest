/** Screen-level tests for the year in review. */
import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { Ledger } from '../../src/domain/model';
import { encodeLedger } from '../../src/storage/codec';
import { createLockStore } from '../../src/storage/lockStore';
import { SAVE_KEY, createLedgerRepository } from '../../src/storage/repository';
import { Root } from '../../src/ui/Root';
import { expense, income, makeLedger, memoryStore } from '../helpers';

const settle = () => act(async () => {});
const press = (label: string | RegExp) => fireEvent.press(screen.getByText(label));
const pressLabel = (label: string | RegExp) => fireEvent.press(screen.getByLabelText(label));

jest.setTimeout(30_000);

async function start(ledger: Ledger) {
  const memory = memoryStore({ [SAVE_KEY]: encodeLedger(ledger) });
  await render(<Root repository={createLedgerRepository(memory.store)} lockStore={createLockStore(memory.store)} />);
  await settle();
  await fireEvent.press(screen.getByRole('tab', { name: 'Reports' }));
  await press('Year in review');
}

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(new Date(2026, 2, 15, 9, 0));
});
afterEach(() => jest.useRealTimers());

it('reviews the running year and the one before', async () => {
  await start(
    makeLedger({
      transactions: [
        income('2025-02-01', 200_000),
        { ...expense('2025-02-03', 80_000, 'c-groceries'), payee: 'Market' },
        income('2026-01-02', 300_000),
        { ...expense('2026-01-05', 120_000, 'c-rent'), payee: 'Landlord' },
        { ...expense('2026-03-02', 30_000, 'c-groceries'), payee: 'Market' },
      ],
    }),
  );
  expect(screen.getByText('2026 so far')).toBeOnTheScreen();
  expect(screen.getByText('$2,000.00 the year before')).toBeOnTheScreen();
  expect(screen.getByText('50% of income')).toBeOnTheScreen();
  expect(screen.getByText('80% · new on the year before')).toBeOnTheScreen();
  expect(screen.getByText('20% · -62.5% on the year before')).toBeOnTheScreen();
  expect(screen.getByText('72 of 74 days without spending; the longest run was 55 days from Tue, Jan 6, 2026.')).toBeOnTheScreen();
  expect(screen.getByRole('button', { name: 'Next year' })).toBeDisabled();

  await pressLabel('Previous year');
  expect(screen.getByText('2025')).toBeOnTheScreen();
  expect(screen.getByText('364 of 365 days without spending; the longest run was 331 days from Tue, Feb 4, 2025.')).toBeOnTheScreen();
  expect(screen.getByText('1 payment')).toBeOnTheScreen();
});
