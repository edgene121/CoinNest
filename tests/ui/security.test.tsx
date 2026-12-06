/** Screen-level tests for the app lock and backups. */
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Alert, AppState, AppStateStatus, Share } from 'react-native';

import { Ledger } from '../../src/domain/model';
import { encodeLedger } from '../../src/storage/codec';
import { LOCK_KEY, createLockStore } from '../../src/storage/lockStore';
import { BEFORE_RESTORE_KEY, SAVE_KEY, createLedgerRepository } from '../../src/storage/repository';
import { Root } from '../../src/ui/Root';
import { describeWait } from '../../src/ui/screens/LockScreen';
import { income, makeLedger, memoryStore } from '../helpers';

const settle = () => act(async () => {});
const press = (label: string | RegExp) => fireEvent.press(screen.getByText(label));
const tab = (name: string) => fireEvent.press(screen.getByRole('tab', { name }));
const type = (label: string, value: string) => fireEvent.changeText(screen.getByLabelText(label), value);
const START = new Date(2026, 2, 15, 9, 0).getTime();

jest.setTimeout(60_000);

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(START);
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

async function open(memory: ReturnType<typeof memoryStore>) {
  const view = await render(<Root repository={createLedgerRepository(memory.store)} lockStore={createLockStore(memory.store)} />);
  // The ledger and the lock load separately.
  for (let round = 0; round < 3; round++) await settle();
  return view;
}

/** Types a PIN on the lock screen and lets the deferred check run. */
async function enterPin(pin: string) {
  await type('PIN', pin);
  await press('Unlock');
  await act(async () => {
    jest.advanceTimersByTime(0);
  });
  await settle();
}

/** The latest AppState change listener the app registered. */
function appStateListener(): (state: AppStateStatus) => void {
  const calls = (AppState.addEventListener as jest.Mock).mock.calls.filter(([event]) => event === 'change');
  return calls[calls.length - 1][1];
}

it('turns the lock on, asks for the PIN and makes guessing slow', async () => {
  const memory = memoryStore({ [SAVE_KEY]: encodeLedger(makeLedger({ transactions: [income('2026-03-01', 100_000)] })) });
  const first = await open(memory);

  await tab('Plan');
  await press('Settings');
  await type('PIN (4 to 8 digits)', '1234');
  await type('Repeat PIN', '1234');
  await press('Turn on app lock');
  expect(screen.getByText('Avoid digits in a row such as 1234.')).toBeOnTheScreen();
  await type('PIN (4 to 8 digits)', '25a80');
  expect(screen.getByLabelText('PIN (4 to 8 digits)').props.value).toBe('2580');
  await type('Repeat PIN', '2581');
  await press('Turn on app lock');
  expect(screen.getByText('The two PINs do not match.')).toBeOnTheScreen();
  await type('Repeat PIN', '2580');
  await press('Turn on app lock');
  await settle();
  expect(screen.getByText('The app lock is on.')).toBeOnTheScreen();
  const stored = memory.values.get(LOCK_KEY)!;
  expect(stored).not.toContain('2580');
  expect(JSON.parse(stored)).toMatchObject({ version: 1, iterations: 20_000, failures: 0, autoLockSeconds: 60 });
  // Opening the app again (a fresh Root reading the same storage) needs the PIN.
  await first.rerender(<Root key="again" repository={createLedgerRepository(memory.store)} lockStore={createLockStore(memory.store)} />);
  for (let round = 0; round < 3; round++) await settle();
  expect(screen.getByText('CoinNest is locked')).toBeOnTheScreen();
  for (let guess = 1; guess <= 5; guess++) await enterPin('1111');
  expect(screen.getByText('That PIN is not right.')).toBeOnTheScreen();
  expect(screen.getByText('Try again in 30 seconds.')).toBeOnTheScreen();
  expect(JSON.parse(memory.values.get(LOCK_KEY)!)).toMatchObject({ failures: 5, blockedUntil: START + 30_000 });
  // The wait survives closing the app, since every guess is saved.
  await act(async () => {
    jest.setSystemTime(START + 30_000);
    jest.advanceTimersByTime(1_000);
  });
  await enterPin('2580');
  expect(screen.getByRole('tab', { name: 'Budget' })).toBeOnTheScreen();
  expect(JSON.parse(memory.values.get(LOCK_KEY)!)).not.toHaveProperty('blockedUntil');

  // Away for less than a minute stays open; longer locks again.
  const changed = appStateListener();
  await act(async () => changed('background'));
  jest.setSystemTime(START + 60_000);
  await act(async () => changed('active'));
  expect(screen.getByRole('tab', { name: 'Budget' })).toBeOnTheScreen();
  await act(async () => changed('background'));
  jest.setSystemTime(START + 200_000);
  await act(async () => changed('active'));
  expect(screen.getByText('CoinNest is locked')).toBeOnTheScreen();
  await enterPin('2580');

  await tab('Plan');
  await press('Settings');
  await type('Current PIN', '0000');
  await press('Turn off');
  await settle();
  expect(screen.getByText('The current PIN is not right.')).toBeOnTheScreen();
  await type('Current PIN', '2580');
  await press('Turn off');
  await settle();
  expect(screen.getByText('The app lock is off.')).toBeOnTheScreen();
  expect(memory.values.get(LOCK_KEY)).toBe('null');
});

it('opens unlocked and says so when the stored lock is damaged', async () => {
  await open(memoryStore({ [LOCK_KEY]: '{"version":1' }));
  await tab('Plan');
  await press('Settings');
  expect(screen.getByText('The saved PIN could not be read, so the app opened without it. Set a new PIN.')).toBeOnTheScreen();
});

it('shares a backup and restores it after showing what it holds', async () => {
  const shared = jest.spyOn(Share, 'share').mockResolvedValue({ action: 'sharedAction', activityType: undefined });
  jest.spyOn(Alert, 'alert').mockImplementation((_title, _message, buttons) => buttons?.find((button) => button.text === 'Replace')?.onPress?.());
  const memory = memoryStore({ [SAVE_KEY]: encodeLedger(makeLedger({ transactions: [income('2026-03-01', 100_000)] })) });
  await open(memory);
  const saved = (): Ledger => JSON.parse(memory.values.get(SAVE_KEY)!);

  await tab('Plan');
  await press('Settings');
  await press('Share a backup');
  await settle();
  expect(shared).toHaveBeenCalledWith({ title: 'coinnest-backup-2026-03-15.json', message: expect.stringContaining('"format":"coinnest-backup"') });
  const backup = shared.mock.calls[0][0].message!;

  await type("Restore: paste the backup's contents", backup.replace('"amount":100000', '"amount":100001'));
  await press('Check backup');
  expect(screen.getByText('The backup was changed or cut short after it was made: its checksum does not match.')).toBeOnTheScreen();

  // Change something, then bring the backup back.
  await press('Done');
  await tab('Accounts');
  await press('Add account');
  await type('Account name', 'Wallet');
  await press('Save account');
  expect(saved().accounts).toHaveLength(4);
  await tab('Plan');
  await press('Settings');
  await type("Restore: paste the backup's contents", backup);
  await press('Check backup');
  expect(screen.getByText('Made 2026-03-15 · 3 accounts · 1 transactions · 2026-03-01 to 2026-03-01')).toBeOnTheScreen();
  await press('Restore this backup');
  await settle();
  expect(screen.getByText('The backup was restored.')).toBeOnTheScreen();
  expect(saved().accounts).toHaveLength(3);
  expect(JSON.parse(memory.values.get(BEFORE_RESTORE_KEY)!).accounts).toHaveLength(4);
});

it('describes waits', () => {
  expect([1_000, 30_000, 59_001, 60_000, 61_000, 3_600_000].map(describeWait)).toEqual([
    '1 second',
    '30 seconds',
    '1 minute',
    '1 minute',
    '2 minutes',
    '60 minutes',
  ]);
});
