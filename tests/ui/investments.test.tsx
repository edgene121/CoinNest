/** Screen-level tests for investment holdings, trades, prices and rebalancing. */
import { act, fireEvent, render, screen } from '@testing-library/react-native';

import { Ledger } from '../../src/domain/model';
import { encodeLedger } from '../../src/storage/codec';
import { createLockStore } from '../../src/storage/lockStore';
import { SAVE_KEY, createLedgerRepository } from '../../src/storage/repository';
import { Root } from '../../src/ui/Root';
import { income, makeLedger, memoryStore } from '../helpers';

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
  await fireEvent.press(screen.getByRole('tab', { name: 'Accounts' }));
  await press('Investments');
  return { saved: (): Ledger => JSON.parse(memory.values.get(SAVE_KEY)!) };
}

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(new Date(2026, 2, 15, 9, 0));
});
afterEach(() => jest.useRealTimers());

it('adds a holding, records trades and a price, and shows gains', async () => {
  const app = await start(makeLedger({ transactions: [income('2026-01-01', 500_000)] }));
  await press('Add holding');
  await type('Holding name', 'World index');
  await type('Symbol (optional)', 'vwrl');
  await press('Save holding');
  await pressLabel('Open World index');

  await type('Trade date (YYYY-MM-DD)', '2026-01-10');
  await type('Units', '10');
  await type('Paid, before fees (USD)', '1000');
  await type('Fee (USD, optional)', '5');
  await press('Record trade');

  await radio('Sell');
  await type('Trade date (YYYY-MM-DD)', '2026-02-10');
  await type('Units', '20');
  await type('Received, before fees (USD)', '300');
  await press('Record trade');
  expect(screen.getByText('The sale on 2026-02-10 sells more units than were held.')).toBeOnTheScreen();
  await type('Units', '2.5');
  await press('Record trade');
  expect(screen.getByText('Sold 2.5')).toBeOnTheScreen();
  expect(screen.getByText(/gain \+\$48\.75/)).toBeOnTheScreen();

  await type('Price per unit (USD)', '150');
  await press('Record price');
  expect(screen.getByText('$1,125.00')).toBeOnTheScreen();
  expect(screen.getByText('Cost $753.75 · unrealized +$371.25 (49.3%)')).toBeOnTheScreen();
  await settle();
  expect(app.saved().trades).toHaveLength(2);
  expect(app.saved().quotes).toEqual([{ id: expect.any(String), holdingId: expect.any(String), date: '2026-03-15', price: 15_000 }]);

  await press('Done');
  expect(screen.getByLabelText('Portfolio value $1,125.00')).toBeOnTheScreen();
  expect(screen.getByText('Net worth with accounts: $6,125.00')).toBeOnTheScreen();
  expect(screen.getByText('World index (VWRL)')).toBeOnTheScreen();
});

it('suggests how to invest new money toward targets', async () => {
  const ledger = makeLedger();
  ledger.holdings = [
    { id: 'h1', name: 'Stocks fund', symbol: '', assetClass: 'funds', targetBps: 8000 },
    { id: 'h2', name: 'Bond fund', symbol: '', assetClass: 'bonds', targetBps: 2000 },
  ];
  ledger.trades = [
    { id: 't1', holdingId: 'h1', date: '2026-01-05', kind: 'buy', quantity: 9_000_000, amount: 90_000, fee: 0 },
    { id: 't2', holdingId: 'h2', date: '2026-01-05', kind: 'buy', quantity: 1_000_000, amount: 10_000, fee: 0 },
  ];
  await start(ledger);
  expect(screen.getByText('Funds')).toBeOnTheScreen();
  expect(screen.getByText('$900.00 · 90%')).toBeOnTheScreen();
  await type('New money to invest (USD)', '500');
  // $1,500 in total: 80% is $1,200 and 20% is $300.
  expect(screen.getByText('$900.00 now, target $1,200.00')).toBeOnTheScreen();
  expect(screen.getByText('+$300.00')).toBeOnTheScreen();
  expect(screen.getByText('+$200.00')).toBeOnTheScreen();
});

it('deletes a holding from its editor', async () => {
  const ledger = makeLedger();
  ledger.holdings = [{ id: 'h1', name: 'Gold', symbol: '', assetClass: 'other' }];
  const app = await start(ledger);
  await pressLabel('Open Gold');
  await press('Edit holding');
  await press('Delete holding');
  expect(screen.getByText('Add holding')).toBeOnTheScreen();
  await settle();
  expect(app.saved().holdings).toEqual([]);
});
