import {
  addHolding,
  addTrade,
  deleteHolding,
  deleteTrade,
  deleteTradeError,
  editHolding,
  editTrade,
  formatQuantity,
  holdingError,
  parseQuantity,
  parseTargetPercent,
  priceOn,
  setQuote,
  tradeError,
  unitPrice,
  valueOf,
} from '../../src/domain/investments/holdings';
import { replayLots } from '../../src/domain/investments/lots';
import { portfolioOn, portfolioSeries, rebalance, returnBps } from '../../src/domain/investments/portfolio';
import { Ledger, Trade } from '../../src/domain/model';
import { makeLedger, seededRandom } from '../helpers';

const U = 1_000_000;

function fundLedger(): Ledger {
  let ledger = addHolding(makeLedger(), { name: 'World index', symbol: 'vwrl ', assetClass: 'funds' }, 'h1');
  ledger = addHolding(ledger, { name: 'Bonds', symbol: 'AGG', assetClass: 'bonds' }, 'h2');
  return ledger;
}

const buy = (date: string, quantity: number, amount: number, fee = 0, holdingId = 'h1') =>
  ({ holdingId, date, kind: 'buy', quantity, amount, fee }) as const;
const sell = (date: string, quantity: number, amount: number, fee = 0, holdingId = 'h1') =>
  ({ holdingId, date, kind: 'sell', quantity, amount, fee }) as const;

describe('units and prices', () => {
  it('reads and writes fractional units exactly', () => {
    expect(parseQuantity('12')).toBe(12 * U);
    expect(parseQuantity('0.5')).toBe(U / 2);
    expect(parseQuantity('1,234567')).toBe(1_234_567);
    expect(parseQuantity('0.0000001')).toBeNull();
    expect(parseQuantity('0')).toBeNull();
    expect(parseQuantity('-1')).toBeNull();
    expect(parseQuantity('99999999999')).toBeNull();
    expect(formatQuantity(12 * U)).toBe('12');
    expect(formatQuantity(1_500_000)).toBe('1.5');
    expect(formatQuantity(1)).toBe('0.000001');
  });

  it('values units at a price, rounding half up, exactly for large positions', () => {
    expect(valueOf(2_500_000, 10_001)).toBe(25_003); // 25,002.5 rounds up
    expect(valueOf(U, 999)).toBe(999);
    expect(valueOf(1, 1)).toBe(0);
    expect(valueOf(1_000_000_000 * U, 1_000_000)).toBe(1_000_000_000_000_000);
    expect(unitPrice(25_000, 2_500_000)).toBe(10_000);
    expect(unitPrice(10_000, 3 * U)).toBe(3_333);
  });

  it('reads target percentages', () => {
    expect(parseTargetPercent('25')).toBe(2500);
    expect(parseTargetPercent('12.5%')).toBe(1250);
    expect(parseTargetPercent('100')).toBe(10_000);
    expect(parseTargetPercent('101')).toBeNull();
    expect(parseTargetPercent('abc')).toBeNull();
  });
});

describe('holdings', () => {
  it('adds and edits holdings, tidying the symbol', () => {
    let ledger = fundLedger();
    expect(ledger.holdings[0]).toEqual({ id: 'h1', name: 'World index', symbol: 'VWRL', assetClass: 'funds' });
    ledger = editHolding(ledger, 'h1', { name: 'World', symbol: 'VWRL', assetClass: 'stocks', targetBps: 6000 });
    expect(ledger.holdings[0]).toEqual({ id: 'h1', name: 'World', symbol: 'VWRL', assetClass: 'stocks', targetBps: 6000 });
  });

  it('refuses duplicate names and targets over 100%', () => {
    let ledger = fundLedger();
    expect(holdingError(ledger, { name: 'bonds', symbol: '', assetClass: 'bonds' })).toBe('Another holding already has that name.');
    expect(holdingError(ledger, { name: '', symbol: '', assetClass: 'bonds' })).toBe('Give the holding a name.');
    ledger = editHolding(ledger, 'h1', { name: 'World index', symbol: '', assetClass: 'funds', targetBps: 7000 });
    expect(holdingError(ledger, { name: 'Bonds', symbol: '', assetClass: 'bonds', targetBps: 3500 }, 'h2')).toMatch(/more than 100%/);
    expect(holdingError(ledger, { name: 'Bonds', symbol: '', assetClass: 'bonds', targetBps: 3000 }, 'h2')).toBeNull();
  });

  it('deletes a holding with its trades and prices', () => {
    let ledger = addTrade(fundLedger(), buy('2026-01-05', U, 10_000), 't1');
    ledger = setQuote(ledger, 'h1', '2026-01-31', 11_000, 'q1');
    ledger = addTrade(ledger, buy('2026-01-05', U, 5_000, 0, 'h2'), 't2');
    ledger = deleteHolding(ledger, 'h1');
    expect(ledger.holdings.map((holding) => holding.id)).toEqual(['h2']);
    expect(ledger.trades.map((trade) => trade.id)).toEqual(['t2']);
    expect(ledger.quotes).toEqual([]);
  });
});

describe('trades', () => {
  it('refuses selling more than is held at the time', () => {
    let ledger = addTrade(fundLedger(), buy('2026-02-01', 2 * U, 20_000), 't1');
    expect(tradeError(ledger, sell('2026-01-15', U, 9_000))).toBe('The sale on 2026-01-15 sells more units than were held.');
    expect(tradeError(ledger, sell('2026-02-02', 3 * U, 9_000))).toMatch(/more units than were held/);
    ledger = addTrade(ledger, sell('2026-02-10', 2 * U, 22_000), 't2');
    // The buy cannot shrink or move after the sale that needs it.
    expect(() => editTrade(ledger, 't1', buy('2026-02-01', U, 10_000))).toThrow(/more units/);
    expect(deleteTradeError(ledger, 't1')).toBe('Later sales need these units. Delete those first.');
    ledger = deleteTrade(ledger, 't2');
    expect(deleteTrade(ledger, 't1').trades).toEqual([]);
  });

  it('checks amounts, units and fees', () => {
    const ledger = fundLedger();
    expect(tradeError(ledger, { ...buy('2026-01-01', U, 100), holdingId: 'zz' })).toBe('Choose a holding.');
    expect(tradeError(ledger, buy('2026-01-01', 0, 100))).toBe('Enter how many units.');
    expect(tradeError(ledger, buy('2026-01-01', U, 0))).toBe('Enter the amount.');
    expect(tradeError(ledger, buy('2026-01-01', U, 100, -1))).toBe('The fee cannot be negative.');
    expect(tradeError(ledger, { holdingId: 'h1', date: '2026-01-01', kind: 'dividend', quantity: 5, amount: 100, fee: 0 })).toBe('A dividend has no units.');
    expect(tradeError(ledger, buy('2026-02-30', U, 100))).toBe('Enter the date as YYYY-MM-DD.');
  });
});

describe('first in, first out', () => {
  it('takes cost from the oldest lots, fees included', () => {
    const trades: Trade[] = [
      { id: 'a', ...buy('2026-01-01', 10 * U, 100_000, 500) }, // 10 units at $10 + $5 fee
      { id: 'b', ...buy('2026-02-01', 10 * U, 150_000) }, // 10 units at $15
      { id: 'c', ...sell('2026-03-01', 15 * U, 300_000, 1_000) }, // 15 units at $20 − $10 fee
      { id: 'd', holdingId: 'h1', date: '2026-03-05', kind: 'dividend', quantity: 0, amount: 2_000, fee: 0 },
    ];
    const replay = replayLots(trades);
    if (!replay.ok) throw new Error(replay.error);
    // Basis: all of lot a ($1,005) and half of lot b ($750).
    expect(replay.sales).toEqual([{ tradeId: 'c', date: '2026-03-01', quantity: 15 * U, proceeds: 299_000, basis: 175_500, gain: 123_500 }]);
    expect(replay.lots).toEqual([{ tradeId: 'b', date: '2026-02-01', quantity: 5 * U, cost: 75_000 }]);
    expect(replay).toMatchObject({ dividends: 2_000, fees: 1_500, invested: 250_500 });
    expect(replayLots(trades, '2026-02-15').ok && replayLots(trades, '2026-02-15')).toMatchObject({ sales: [], dividends: 0 });
  });

  it('never loses or invents cost when selling in odd pieces', () => {
    const random = seededRandom(5);
    for (let round = 0; round < 40; round++) {
      const trades: Trade[] = [];
      let held = 0;
      let paid = 0;
      for (let index = 0; index < 12; index++) {
        const date = `2026-01-${String(index + 1).padStart(2, '0')}`;
        if (held > 0 && random.next() < 0.4) {
          const quantity = random.int(1, held);
          trades.push({ id: `s${index}`, ...sell(date, quantity, random.int(1, 90_000)) });
          held -= quantity;
        } else {
          const quantity = random.int(1, 7 * U);
          const amount = random.int(1, 90_000);
          const fee = random.int(0, 300);
          trades.push({ id: `b${index}`, ...buy(date, quantity, amount, fee) });
          held += quantity;
          paid += amount + fee;
        }
      }
      const replay = replayLots(trades);
      if (!replay.ok) throw new Error(replay.error);
      const basis = replay.sales.reduce((sum, sale) => sum + sale.basis, 0);
      const left = replay.lots.reduce((sum, lot) => sum + lot.cost, 0);
      expect(basis + left).toBe(paid);
      expect(replay.lots.reduce((sum, lot) => sum + lot.quantity, 0)).toBe(held);
    }
  });
});

describe('portfolio', () => {
  function invested(): Ledger {
    let ledger = fundLedger();
    ledger = addTrade(ledger, buy('2026-01-10', 10 * U, 100_000, 0), 't1');
    ledger = addTrade(ledger, buy('2026-01-12', 100 * U, 50_000, 0, 'h2'), 't2');
    ledger = addTrade(ledger, sell('2026-02-10', 2 * U, 30_000), 't3');
    ledger = setQuote(ledger, 'h1', '2026-02-28', 12_000, 'q1');
    return ledger;
  }

  it('uses the latest quote, or the latest trade price without one', () => {
    const ledger = invested();
    expect(priceOn(ledger, 'h1', '2026-01-31')).toEqual({ price: 10_000, date: '2026-01-10', from: 'trade' });
    expect(priceOn(ledger, 'h1', '2026-02-15')).toEqual({ price: 15_000, date: '2026-02-10', from: 'trade' });
    expect(priceOn(ledger, 'h1', '2026-03-01')).toEqual({ price: 12_000, date: '2026-02-28', from: 'quote' });
    expect(priceOn(ledger, 'h1', '2025-12-31')).toBeNull();
    // A newer quote for the same day replaces the old one.
    expect(setQuote(ledger, 'h1', '2026-02-28', 12_500, 'q2').quotes).toEqual([{ id: 'q2', holdingId: 'h1', date: '2026-02-28', price: 12_500 }]);
  });

  it('adds up value, cost, gains and allocation', () => {
    const portfolio = portfolioOn(invested(), '2026-03-01');
    const world = portfolio.positions[0];
    expect(world).toMatchObject({ quantity: 8 * U, cost: 80_000, price: 12_000, value: 96_000, unrealized: 16_000, realized: 10_000 });
    expect(portfolio).toMatchObject({ value: 146_000, cost: 130_000, unrealized: 16_000, realized: 10_000, unpriced: [] });
    expect(portfolio.allocation).toEqual([
      { assetClass: 'funds', value: 96_000, share: 6575 },
      { assetClass: 'bonds', value: 50_000, share: 3425 },
    ]);
    expect(returnBps(16_000, 80_000)).toBe(2000);
    expect(returnBps(5, 0)).toBeNull();
  });


  it('suggests trades toward target weights', () => {
    let ledger = invested();
    ledger = editHolding(ledger, 'h1', { name: 'World index', symbol: '', assetClass: 'funds', targetBps: 6000 });
    ledger = editHolding(ledger, 'h2', { name: 'Bonds', symbol: '', assetClass: 'bonds', targetBps: 4000 });
    const portfolio = portfolioOn(ledger, '2026-03-01');
    // $1,460 + $40 = $1,500: 60% is $900, 40% is $600.
    expect(rebalance(portfolio, 4_000, true)).toEqual([
      { holdingId: 'h1', current: 96_000, target: 90_000, change: -6_000 },
      { holdingId: 'h2', current: 50_000, target: 60_000, change: 10_000 },
    ]);
    // Without selling, the new money goes where it is short.
    expect(rebalance(portfolio, 4_000, false).map((line) => line.change)).toEqual([0, 4_000]);
    expect(rebalance(portfolio, 50_000, false).map((line) => line.change)).toEqual([21_600, 28_400]);
    expect(rebalance(portfolioOn(invested(), '2026-03-01'), 1_000, true)).toEqual([]);
  });

  it('values the portfolio at each month end', () => {
    expect(portfolioSeries(invested(), '2025-12', '2026-02')).toEqual([
      { month: '2025-12', value: 0, cost: 0 },
      { month: '2026-01', value: 150_000, cost: 150_000 },
      { month: '2026-02', value: 146_000, cost: 130_000 },
    ]);
  });
});
