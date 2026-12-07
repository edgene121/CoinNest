import { computeBudget, setAssignment } from '../../src/domain/budget';
import { baseView, convertedBalances, hasForeignAccounts } from '../../src/domain/currency/convert';
import {
  RATE_SCALE,
  chainRates,
  convertAmount,
  convertOn,
  deleteRate,
  findRate,
  formatRate,
  invertRate,
  parseRate,
  rateError,
  setRate,
} from '../../src/domain/currency/rates';
import { accountError, addTransaction, currencyError, editAccount } from '../../src/domain/ledger';
import { ExchangeRate, Ledger } from '../../src/domain/model';
import { findCurrency } from '../../src/domain/money';
import { cashFlow, netWorthSeries, spendingByCategory } from '../../src/domain/reports';
import { balances, transactionError } from '../../src/domain/transactions';
import { SAVE_VERSION, decodeLedger, encodeLedger } from '../../src/storage/codec';
import { expense, income, makeLedger, seededRandom, transfer } from '../helpers';

const usd = findCurrency('USD')!;
const eur = findCurrency('EUR')!;
const jpy = findCurrency('JPY')!;
const kwd = findCurrency('KWD')!;
const rate = (date: string, from: string, to: string, value: string, id = `${from}${to}${date}`): ExchangeRate => ({
  id,
  date,
  from,
  to,
  rate: parseRate(value)!,
});

describe('rates', () => {
  it('reads and writes rates exactly', () => {
    expect(parseRate('1.0842')).toBe(108_420_000);
    expect(parseRate('0,00655')).toBe(655_000);
    expect(parseRate('150')).toBe(150 * RATE_SCALE);
    expect(parseRate('0')).toBeNull();
    expect(parseRate('1.123456789')).toBeNull();
    expect(parseRate('-1')).toBeNull();
    expect(formatRate(108_420_000)).toBe('1.0842');
    expect(formatRate(150 * RATE_SCALE)).toBe('150.00');
  });

  it('converts between currencies with different decimals, rounding half away from zero', () => {
    expect(convertAmount(10_000, parseRate('1.0842')!, eur, usd)).toBe(10_842);
    expect(convertAmount(-10_000, parseRate('1.0842')!, eur, usd)).toBe(-10_842);
    expect(convertAmount(1_000, parseRate('150.25')!, usd, jpy)).toBe(1503); // ¥1,502.5 rounds up
    expect(convertAmount(150_000, parseRate('0.0066')!, jpy, usd)).toBe(99_000);
    expect(convertAmount(1, parseRate('0.5')!, usd, usd)).toBe(1); // 0.5 cents rounds up
    expect(convertAmount(12_345, parseRate('0.30')!, usd, kwd)).toBe(37_035);
    // Huge amounts stay exact.
    expect(convertAmount(1_000_000_000_000, parseRate('9999999.99999999')!, usd, usd)).toBe(9_999_999_999_999_990_000);
  });

  it('inverts and chains rates', () => {
    expect(invertRate(parseRate('2')!)).toBe(parseRate('0.5'));
    expect(invertRate(parseRate('3')!)).toBe(33_333_333);
    expect(chainRates(parseRate('1.1')!, parseRate('150')!)).toBe(parseRate('165'));
  });

  const rates = [
    rate('2026-01-01', 'EUR', 'USD', '1.10'),
    rate('2026-02-01', 'EUR', 'USD', '1.20'),
    rate('2026-01-15', 'USD', 'JPY', '150'),
    rate('2026-03-01', 'USD', 'EUR', '0.80'),
  ];

  it('uses the latest rate on or before the day', () => {
    expect(findRate(rates, 'EUR', 'USD', '2025-12-31')).toBeNull();
    expect(findRate(rates, 'EUR', 'USD', '2026-01-31')).toEqual({ rate: parseRate('1.1'), asOf: '2026-01-01', path: ['EUR', 'USD'] });
    expect(findRate(rates, 'EUR', 'USD', '2026-02-01')?.rate).toBe(parseRate('1.2'));
    // A newer rate entered the other way round wins.
    expect(findRate(rates, 'EUR', 'USD', '2026-03-05')).toEqual({ rate: parseRate('1.25'), asOf: '2026-03-01', path: ['EUR', 'USD'] });
    expect(findRate(rates, 'USD', 'USD', '2026-03-05')?.rate).toBe(RATE_SCALE);
  });

  it('goes through a third currency when there is no direct rate', () => {
    expect(findRate(rates, 'EUR', 'JPY', '2026-02-10')).toEqual({ rate: parseRate('180'), asOf: '2026-01-15', path: ['EUR', 'USD', 'JPY'] });
    expect(findRate(rates, 'JPY', 'EUR', '2026-02-10')?.path).toEqual(['JPY', 'USD', 'EUR']);
    expect(findRate(rates, 'EUR', 'JPY', '2026-01-10')).toBeNull();
    expect(convertOn({ rates }, 10_000, 'EUR', 'JPY', '2026-02-10')).toBe(18_000);
    expect(convertOn({ rates }, 10_000, 'EUR', 'GBP', '2026-02-10')).toBeNull();
  });

  it('round-trips within a rounding unit', () => {
    const random = seededRandom(21);
    for (let i = 0; i < 300; i++) {
      const scaled = random.int(1_000_000, 50_000_000_000);
      const amount = random.int(1, 100_000_000);
      const there = convertAmount(amount, scaled, usd, eur);
      const back = convertAmount(there, invertRate(scaled), eur, usd);
      // Rounding to a cent on the way there, magnified by the way back, plus the inverted rate's own rounding.
      const inverse = invertRate(scaled);
      const bound = (0.5 * inverse) / RATE_SCALE + (amount * 0.5) / inverse + 1;
      expect(Math.abs(back - amount)).toBeLessThanOrEqual(bound);
    }
  });

  it('validates and stores rates, replacing one for the same pair and day', () => {
    expect(rateError({ date: '2026-01-01', from: 'USD', to: 'USD', rate: 1 })).toBe('Choose two different currencies.');
    expect(rateError({ date: '2026-01-01', from: 'USD', to: 'XXX', rate: 1 })).toBe('Choose two currencies.');
    expect(rateError({ date: '2026-02-30', from: 'USD', to: 'EUR', rate: 1 })).toMatch(/date/);
    expect(rateError({ date: '2026-01-01', from: 'USD', to: 'EUR', rate: 0 })).toMatch(/rate/);
    let ledger = setRate(makeLedger(), { date: '2026-01-01', from: 'EUR', to: 'USD', rate: parseRate('1.1')! }, 'a');
    ledger = setRate(ledger, { date: '2026-01-01', from: 'USD', to: 'EUR', rate: parseRate('0.9')! }, 'b');
    expect(ledger.rates.map((item) => item.id)).toEqual(['b']);
    expect(deleteRate(ledger, 'b').rates).toEqual([]);
  });
});

/** USD budget with a euro account and a yen card. */
function travelLedger(): Ledger {
  const ledger = makeLedger({
    rates: [rate('2026-01-01', 'EUR', 'USD', '1.10'), rate('2026-02-01', 'EUR', 'USD', '1.20'), rate('2026-01-01', 'USD', 'JPY', '150')],
  });
  ledger.accounts.push(
    { id: 'euro', name: 'Euro account', kind: 'bank', openingBalance: 100_000, openedOn: '2026-01-01', closed: false, currency: 'EUR' },
    { id: 'yen', name: 'Yen card', kind: 'card', openingBalance: 0, openedOn: '2026-01-01', closed: false, currency: 'JPY' },
  );
  ledger.transactions.push(
    income('2026-01-02', 300_000),
    expense('2026-01-10', 5_000, 'c-dining', 'euro'),
    expense('2026-01-12', 3_000, 'c-dining', 'yen'),
    { ...transfer('2026-01-20', 55_000, 'bank', 'euro'), toAmount: 50_000 },
    expense('2026-02-03', 10_000, 'c-groceries', 'euro'),
  );
  return ledger;
}

describe('accounts in other currencies', () => {
  it('keeps balances in each account’s own currency', () => {
    const ledger = travelLedger();
    expect(hasForeignAccounts(ledger)).toBe(true);
    expect(Object.fromEntries(balances(ledger))).toMatchObject({ bank: 245_000, euro: 135_000, yen: -3000 });
  });

  it('converts each transaction at its own date for the budget', () => {
    const { ledger: view, missing } = baseView(travelLedger());
    expect(missing).toEqual([]);
    expect(view.accounts.find((account) => account.id === 'euro')!.openingBalance).toBe(110_000);
    const amounts = view.transactions.map((transaction) => transaction.amount);
    // €50 at 1.10, ¥3,000 at 1/150, the transfer at its sending side, €100 at 1.20.
    expect(amounts).toEqual([300_000, 5500, 2000, 55_000, 12_000]);
    expect(view.transactions.every((transaction) => transaction.toAmount === undefined)).toBe(true);
    // Cached for the same ledger object.
    expect(baseView(travelLedger()).ledger).not.toBe(view);
  });

  it('runs the budget and reports in the budget currency', () => {
    let ledger = travelLedger();
    ledger = setAssignment(ledger, '2026-01', 'c-dining', 10_000);
    const budget = computeBudget(ledger, '2026-01');
    expect(budget.toBeAssigned).toBe(300_000 + 110_000 - 10_000);
    expect(budget.envelopes.find((envelope) => envelope.categoryId === 'c-dining')!.activity).toBe(-7500);
    expect(spendingByCategory(ledger, '2026-01')).toEqual([{ categoryId: 'c-dining', spent: 7500, share: 10_000 }]);
    expect(cashFlow(ledger, '2026-02', '2026-02')[0].spending).toBe(12_000);
  });

  it('values net worth at each month end’s rate', () => {
    const series = netWorthSeries(travelLedger(), '2026-01', '2026-02');
    // January: $245,000 cents + €1,450 × 1.10 − ¥3,000 / 150.
    expect(series[0]).toEqual({ month: '2026-01', assets: 245_000 + 159_500, debts: 2000, netWorth: 245_000 + 159_500 - 2000 });
    // February: the euro balance is worth more at 1.20.
    expect(series[1].assets).toBe(245_000 + 162_000);
  });

  it('leaves out and reports what has no rate', () => {
    const ledger = { ...travelLedger(), rates: [] };
    const { ledger: view, missing } = baseView(ledger);
    expect(missing).toEqual([
      // The opening balance and two expenses; the transfer converts from its dollar side.
      { currency: 'EUR', date: '2026-01-01', count: 3 },
      { currency: 'JPY', date: '2026-01-12', count: 1 },
    ]);
    expect(view.transactions.map((transaction) => transaction.amount)).toEqual([300_000, 55_000]);
    const worth = convertedBalances(ledger, '2026-02-28');
    expect(worth.accounts.get('euro')).toEqual({ currency: 'EUR', native: 135_000, converted: null });
    expect(worth.missing.map((item) => item.currency)).toEqual(['EUR', 'JPY']);
    expect(worth.total).toBe(245_000);
  });

  it('requires the amount received for a transfer between currencies, and only then', () => {
    const ledger = travelLedger();
    const draft = { kind: 'transfer' as const, date: '2026-03-01', amount: 1000, accountId: 'bank', toAccountId: 'euro', payee: '', note: '' };
    expect(transactionError(ledger, draft)).toBe('Enter the amount that arrived in the other currency.');
    expect(transactionError(ledger, { ...draft, toAmount: 900 })).toBeNull();
    expect(transactionError(ledger, { ...draft, toAccountId: 'save', toAmount: 900 })).toBe('Both accounts use the same currency.');
    expect(transactionError(ledger, { ...draft, kind: 'expense', categoryId: 'c-rent', toAccountId: undefined, toAmount: 900 })).toBe(
      'Only transfers go to a second account.',
    );
    const added = addTransaction(ledger, { ...draft, toAmount: 900 }, 'x');
    expect(added.transactions.at(-1)).toMatchObject({ toAmount: 900 });
    // Switching to a same-currency transfer would drop toAmount via validation.
    expect(() => addTransaction(ledger, { ...draft, kind: 'expense', categoryId: 'c-rent' }, 'y')).not.toThrow();
  });

  it('pins an account’s currency once it has transactions', () => {
    const ledger = travelLedger();
    const euro = { name: 'Euro account', kind: 'bank' as const, openingBalance: 100_000, openedOn: '2026-01-01' };
    expect(accountError(ledger, { ...euro, currency: 'GBP' }, 'euro')).toBe('The currency cannot change once the account has transactions.');
    expect(accountError(ledger, { ...euro, currency: 'EUR' }, 'euro')).toBeNull();
    expect(accountError(ledger, { ...euro, name: 'Pounds', currency: 'XXX' })).toBe('Unknown currency.');
    // Choosing the budget currency stores no currency at all.
    const edited = editAccount(ledger, 'save', { name: 'Savings', kind: 'savings', openingBalance: 0, openedOn: '2026-01-01', currency: 'USD' });
    expect(edited.accounts.find((account) => account.id === 'save')).not.toHaveProperty('currency');
    expect(currencyError(ledger, 'EUR')).toBe('The budget currency cannot change while some accounts use their own currency.');
  });

  it('saves and loads currencies, rates and amounts received', () => {
    const ledger = travelLedger();
    expect(decodeLedger(encodeLedger(ledger))).toEqual({ ok: true, version: SAVE_VERSION, data: ledger });
    const broken = JSON.parse(encodeLedger(ledger));
    delete broken.transactions[3].toAmount;
    expect(decodeLedger(JSON.stringify(broken))).toEqual({ ok: false, error: 'A transfer between currencies is missing the amount received.' });
  });
});
