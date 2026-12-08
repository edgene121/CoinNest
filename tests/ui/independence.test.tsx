/** Screen-level tests for the financial independence planner. */
import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { encodeLedger } from '../../src/storage/codec';
import { createLockStore } from '../../src/storage/lockStore';
import { SAVE_KEY, createLedgerRepository } from '../../src/storage/repository';
import { Root } from '../../src/ui/Root';
import { expense, income, makeLedger, memoryStore } from '../helpers';

const settle = () => act(async () => {});
const press = (label: string | RegExp) => fireEvent.press(screen.getByText(label));
const type = (label: string, value: string) => fireEvent.changeText(screen.getByLabelText(label), value);

jest.setTimeout(30_000);

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(new Date(2026, 2, 15, 9, 0));
});
afterEach(() => jest.useRealTimers());

it('takes spending and saving from the ledger and projects the date', async () => {
  const ledger = makeLedger({ transactions: [income('2026-01-01', 900_000), expense('2026-01-10', 100_000), expense('2026-02-10', 100_000)] });
  const memory = memoryStore({ [SAVE_KEY]: encodeLedger(ledger) });
  await render(<Root repository={createLedgerRepository(memory.store)} lockStore={createLockStore(memory.store)} />);
  await settle();
  await fireEvent.press(screen.getByRole('tab', { name: 'Plan' }));
  await press('Independence');

  expect(screen.getByText('Spending and saving below are averages of the last 2 full months.')).toBeOnTheScreen();
  expect(screen.getByDisplayValue('12000.00')).toBeOnTheScreen();
  expect(screen.getByDisplayValue('3500.00')).toBeOnTheScreen();
  expect(screen.getByText('$300,000.00')).toBeOnTheScreen();
  expect(screen.getByText(/^Reached \w{3} \d{4}, in \d+ years( \d+ months?)?: \$[\d,]+\.\d\d saved and \$[\d,]+\.\d\d growth\.$/)).toBeOnTheScreen();

  // Without growth: $7,000 now and $3,500 a month leave $293,000 to save, 84 months from April.
  await type('Return after inflation (% a year)', '0');
  expect(screen.getByText('Reached Mar 2033, in 7 years: $293,000.00 saved and $0.00 growth.')).toBeOnTheScreen();
  expect(screen.getByText('Saving $350.00 more each month would get there 7 months sooner.')).toBeOnTheScreen();

  await type('Withdrawal rate (% a year)', '0');
  expect(screen.getByText('Enter a withdrawal rate above zero, such as 4.')).toBeOnTheScreen();
  expect(screen.queryByText(/^Reached/)).toBeNull();
  await type('Withdrawal rate (% a year)', '5');
  expect(screen.getByText('$240,000.00')).toBeOnTheScreen();

  await press('Done');
  expect(screen.getByText('Savings goals')).toBeOnTheScreen();
});
