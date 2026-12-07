/**
 * What the portfolio is worth: each holding's units at its latest price, the
 * cost of the units still held, gains, allocation by kind of asset, and how
 * to move toward target weights.
 */
import { DayKey, MonthKey, lastDayOf, monthRange } from '../date';
import { Money, allocate } from '../money';
import { AssetClass, Holding, Ledger } from '../model';
import { priceOn, valueOf } from './holdings';
import { replayLots } from './lots';

export interface Position {
  holding: Holding;
  /** Scaled units held. */
  quantity: number;
  /** Cost of the units held, fees included. */
  cost: Money;
  price: Money | null;
  priceDate: DayKey | null;
  /** Null when the holding has units but no price. */
  value: Money | null;
  /** Value minus cost; null without a price. */
  unrealized: Money | null;
  /** Gains and losses on units already sold. */
  realized: Money;
  /** Dividends received, after fees. */
  dividends: Money;
}

export function positionOf(ledger: Ledger, holding: Holding, date: DayKey): Position {
  const replay = replayLots(
    ledger.trades.filter((trade) => trade.holdingId === holding.id),
    date,
  );
  // Saved trades are checked when entered, so a failed replay only comes from a damaged save.
  if (!replay.ok) throw new Error(replay.error);
  const quantity = replay.lots.reduce((total, lot) => total + lot.quantity, 0);
  const cost = replay.lots.reduce((total, lot) => total + lot.cost, 0);
  const quote = priceOn(ledger, holding.id, date);
  const value = quantity === 0 ? 0 : quote === null ? null : valueOf(quantity, quote.price);
  return {
    holding,
    quantity,
    cost,
    price: quote?.price ?? null,
    priceDate: quote?.date ?? null,
    value,
    unrealized: value === null ? null : value - cost,
    realized: replay.sales.reduce((total, sale) => total + sale.gain, 0),
    dividends: replay.dividends,
  };
}

export interface AllocationRow {
  assetClass: AssetClass;
  value: Money;
  /** Basis points of the priced value; the shares add up to 10,000. */
  share: number;
}

export interface Portfolio {
  date: DayKey;
  positions: Position[];
  /** Sum of the priced positions. */
  value: Money;
  cost: Money;
  unrealized: Money;
  realized: Money;
  dividends: Money;
  /** Holdings with units but no price, left out of the value. */
  unpriced: string[];
  allocation: AllocationRow[];
}

export function portfolioOn(ledger: Ledger, date: DayKey): Portfolio {
  const positions = ledger.holdings.map((holding) => positionOf(ledger, holding, date));
  const priced = positions.filter((position) => position.value !== null);
  const byClass = new Map<AssetClass, Money>();
  for (const position of priced) {
    if (position.value! > 0) byClass.set(position.holding.assetClass, (byClass.get(position.holding.assetClass) ?? 0) + position.value!);
  }
  const classes = [...byClass].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const shares = allocate(10_000, classes.map(([, value]) => value));
  const total = (pick: (position: Position) => Money) => positions.reduce((sum, position) => sum + pick(position), 0);
  return {
    date,
    positions,
    value: priced.reduce((sum, position) => sum + position.value!, 0),
    cost: priced.reduce((sum, position) => sum + position.cost, 0),
    unrealized: priced.reduce((sum, position) => sum + position.unrealized!, 0),
    realized: total((position) => position.realized),
    dividends: total((position) => position.dividends),
    unpriced: positions.filter((position) => position.value === null).map((position) => position.holding.id),
    allocation: classes.map(([assetClass, value], index) => ({ assetClass, value, share: shares[index] })),
  };
}

/** A gain as basis points of what it cost; null when nothing was paid. */
export function returnBps(gain: Money, cost: Money): number | null {
  return cost > 0 ? Math.round((gain * 10_000) / cost) : null;
}

export interface RebalanceLine {
  holdingId: string;
  current: Money;
  /** The value the target weight asks for after the change. */
  target: Money;
  /** Positive to buy, negative to sell. */
  change: Money;
}

/**
 * How to bring holdings with a target weight to that weight, after adding
 * `newMoney`. With `sell` false nothing is sold: the new money goes to the
 * holdings furthest below target, in proportion to how far below they are.
 * Holdings without a target, or without a price, keep their value.
 */
export function rebalance(portfolio: Portfolio, newMoney: Money, sell: boolean): RebalanceLine[] {
  const targeted = portfolio.positions.filter((position) => position.holding.targetBps !== undefined && position.value !== null);
  if (targeted.length === 0) return [];
  const total = portfolio.value + newMoney;
  const goals = allocate(
    total,
    [...targeted.map((position) => position.holding.targetBps!), 10_000 - targeted.reduce((sum, position) => sum + position.holding.targetBps!, 0)],
  );
  const lines = targeted.map((position, index) => ({
    holdingId: position.holding.id,
    current: position.value!,
    target: goals[index],
    change: goals[index] - position.value!,
  }));
  if (sell) return lines;
  const gaps = lines.map((line) => Math.max(0, line.change));
  const gapTotal = gaps.reduce((sum, gap) => sum + gap, 0);
  const spend = Math.min(Math.max(0, newMoney), gapTotal);
  const buys = gapTotal === 0 ? gaps.map(() => 0) : allocate(spend, gaps);
  return lines.map((line, index) => ({ ...line, change: buys[index] }));
}

export interface ValuePoint {
  month: MonthKey;
  value: Money;
  cost: Money;
}

/** The portfolio's value and cost at the end of each month in the range. */
export function portfolioSeries(ledger: Ledger, from: MonthKey, to: MonthKey): ValuePoint[] {
  return monthRange(from, to).map((month) => {
    const portfolio = portfolioOn(ledger, lastDayOf(month));
    return { month, value: portfolio.value, cost: portfolio.cost };
  });
}
