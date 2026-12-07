/**
 * First in, first out: each buy opens a lot whose cost includes its fee, and
 * a sale takes units from the oldest lots. The cost of part of a lot is its
 * share of the lot's cost, rounded half up; whatever cost is left stays with
 * the lot, so cost is never lost or counted twice.
 */
import { DayKey } from '../date';
import { Money } from '../money';
import { Trade } from '../model';

export interface Lot {
  tradeId: string;
  date: DayKey;
  /** Scaled units still held from this buy. */
  quantity: number;
  /** What those units cost, fees included. */
  cost: Money;
}

export interface Sale {
  tradeId: string;
  date: DayKey;
  quantity: number;
  /** What the sale brought in after fees. */
  proceeds: Money;
  /** The cost of the units sold. */
  basis: Money;
  gain: Money;
}

export type Replay =
  | { ok: true; lots: Lot[]; sales: Sale[]; dividends: Money; fees: Money; invested: Money }
  | { ok: false; error: string };

/** The cost of `take` units out of a lot, rounded half up. */
function partCost(lot: Lot, take: number): Money {
  if (take === lot.quantity) return lot.cost;
  const product = BigInt(lot.cost) * BigInt(take) * 2n + BigInt(lot.quantity);
  return Number(product / (BigInt(lot.quantity) * 2n));
}

/** Trades in date order; on the same day in the order they were entered. */
export function sortTrades(trades: readonly Trade[]): Trade[] {
  return trades
    .map((trade, index) => ({ trade, index }))
    .sort((a, b) => (a.trade.date === b.trade.date ? a.index - b.index : a.trade.date < b.trade.date ? -1 : 1))
    .map(({ trade }) => trade);
}

/** Replays one holding's trades, up to and including `through` when given. */
export function replayLots(trades: readonly Trade[], through?: DayKey): Replay {
  const lots: Lot[] = [];
  const sales: Sale[] = [];
  let dividends = 0;
  let fees = 0;
  let invested = 0;
  for (const trade of sortTrades(trades)) {
    if (through !== undefined && trade.date > through) break;
    fees += trade.fee;
    if (trade.kind === 'dividend') {
      dividends += trade.amount - trade.fee;
      continue;
    }
    if (trade.kind === 'buy') {
      lots.push({ tradeId: trade.id, date: trade.date, quantity: trade.quantity, cost: trade.amount + trade.fee });
      invested += trade.amount + trade.fee;
      continue;
    }
    let left = trade.quantity;
    let basis = 0;
    while (left > 0) {
      const lot = lots[0];
      if (lot === undefined) return { ok: false, error: `The sale on ${trade.date} sells more units than were held.` };
      const take = Math.min(left, lot.quantity);
      const cost = partCost(lot, take);
      basis += cost;
      left -= take;
      lot.quantity -= take;
      lot.cost -= cost;
      if (lot.quantity === 0) lots.shift();
    }
    const proceeds = trade.amount - trade.fee;
    sales.push({ tradeId: trade.id, date: trade.date, quantity: trade.quantity, proceeds, basis, gain: proceeds - basis });
  }
  return { ok: true, lots, sales, dividends, fees, invested };
}
