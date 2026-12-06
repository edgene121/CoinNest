/** Screen-level tests for statement import and categorization rules. */
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Alert, AlertButton } from 'react-native';

import { Ledger } from '../../src/domain/model';
import { encodeLedger } from '../../src/storage/codec';
import { SAVE_KEY, createLedgerRepository } from '../../src/storage/repository';
import { createLockStore } from '../../src/storage/lockStore';
import { Root } from '../../src/ui/Root';
import { expense, makeLedger, memoryStore } from '../helpers';

const settle = () => act(async () => {});
const press = (label: string | RegExp) => fireEvent.press(screen.getByText(label));
const pressLabel = (label: string) => fireEvent.press(screen.getByLabelText(label));
const radio = (name: string) => fireEvent.press(screen.getByRole('radio', { name }));
const type = (label: string, value: string) => fireEvent.changeText(screen.getByLabelText(label), value);

jest.setTimeout(30_000);

async function start(ledger: Ledger) {
  const memory = memoryStore({ [SAVE_KEY]: encodeLedger(ledger) });
  await render(<Root repository={createLedgerRepository(memory.store)} lockStore={createLockStore(memory.store)} />);
  await settle();
  await fireEvent.press(screen.getByRole('tab', { name: 'Plan' }));
  return { saved: (): Ledger => JSON.parse(memory.values.get(SAVE_KEY)!) };
}

const STATEMENT = [
  'Date;Description;Amount',
  '01/03/2026;CORNER MARKET 0042;-45,20',
  '02/03/2026;Mystery shop;-9,99',
  '04/03/2026;CORNER MARKET 0042;-12,00',
].join('\n');

let alert: jest.SpyInstance;
beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(new Date(2026, 2, 15, 9, 0));
  alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

it('imports a pasted statement, skipping what is already recorded, and undoes it', async () => {
  const app = await start(makeLedger({ transactions: [{ ...expense('2026-03-04', 1200), payee: 'Corner Market' }] }));
  await press('Rules');
  await press('Add rule');
  await type('Payee contains', 'corner market');
  await radio('Groceries');
  await type('Rename payee to (optional)', 'Corner Market');
  await press('Save rule');
  expect(screen.getByText(/payee contains “corner market”/)).toBeOnTheScreen();
  await press('Done');

  await press('Import statement');
  await type('Statement CSV', STATEMENT);
  expect(screen.getByText('1 of 3 rows selected · net -$45.20')).toBeOnTheScreen();
  expect(screen.getByText('New: 1 · Already recorded: 1 · Needs a category: 1')).toBeOnTheScreen();
  // 01/03 and 04/03 read either way round, so the screen asks to check.
  expect(screen.getByText(/could be day-first or month-first/)).toBeOnTheScreen();

  await fireEvent.press(screen.getAllByRole('radio', { name: 'Household' }).at(-1)!);
  expect(screen.getByText('2 of 3 rows selected · net -$55.19')).toBeOnTheScreen();
  await press('Import 2 transactions');
  expect(screen.getByText('Imported 2 transactions.')).toBeOnTheScreen();
  await settle();
  const imported = app.saved().transactions.filter((t) => t.importId !== undefined);
  expect(imported.map((t) => [t.date, t.amount, t.categoryId, t.payee])).toEqual([
    ['2026-03-01', 4520, 'c-groceries', 'Corner Market'],
    ['2026-03-02', 999, 'c-household', 'Mystery shop'],
  ]);

  await pressLabel('Undo import of Sun, Mar 15, 2026');
  const buttons = alert.mock.lastCall![2] as AlertButton[];
  await act(async () => buttons.find((button) => button.text === 'Undo import')!.onPress?.());
  await settle();
  expect(app.saved().transactions).toHaveLength(1);
});

it('lets the user correct the date format and remembers the layout', async () => {
  const app = await start(makeLedger());
  await press('Import statement');
  await type('Statement CSV', STATEMENT);
  await radio('12/31/2026');
  // The first list is the fallback for spending no rule recognizes.
  await fireEvent.press(screen.getAllByRole('radio', { name: 'Dining out' })[0]);
  await press('Import 3 transactions');
  await settle();
  expect(app.saved().transactions.map((t) => t.date)).toEqual(['2026-01-03', '2026-02-03', '2026-04-03']);
  expect(app.saved().importProfiles[0].mapping.dateFormat).toBe('MDY');

  await type('Statement CSV', STATEMENT);
  expect(screen.getByText(/layout remembered/)).toBeOnTheScreen();
  expect(screen.getByText('0 of 3 rows selected · net $0.00')).toBeOnTheScreen();
});

it('says when pasted text is not a statement', async () => {
  await start(makeLedger());
  await press('Import statement');
  await type('Statement CSV', 'hello\nworld');
  expect(screen.getByText(/No column of dates was found/)).toBeOnTheScreen();
});
