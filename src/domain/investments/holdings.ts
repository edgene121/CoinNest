/**
 * Investment holdings, their trades and price quotes: units, validation and
 * every change to them. Units are integers scaled by 10^6, so fractional
 * shares and coins are exact; a value is units × price, rounded half up to a
 * whole minor unit with BigInt so large positions stay exact.
 */
import { DayKey, isDayKey } from '../date';
import { MAX_AMOUNT, Money } from '../money';
import { AssetClass, Holding, Ledger, Quote, Trade } from '../model';
import { MAX_TEXT } from '../transactions';
import { replayLots } from './lots';

export const UNIT_SCALE = 1_000_000;
const UNIT_SCALE_BIG = 1_000_000n;
/** At most a billion units of anything, so scaled units stay exact. */
export const MAX_QUANTITY = 1_000_000_000 * UNIT_SCALE;

export const ASSET_CLASSES: readonly { value: AssetClass; label: string }[] = [
  { value: 'stocks', label: 'Stocks' },
  { value: 'funds', label: 'Funds' },
  { value: 'bonds', label: 'Bonds' },
  { value: 'property', label: 'Property' },
  { value: 'crypto', label: 'Crypto' },
  { value: 'cash', label: 'Cash' },
  { value: 'other', label: 'Other' },
];

export function assetClassLabel(value: AssetClass): string {
  return ASSET_CLASSES.find((item) => item.value === value)?.label ?? value;
}

/** Reads "12", "0.5" or "1,25" units; null for anything else, including zero. */
export function parseQuantity(text: string): number | null {
  const match = /^\s*(\d{1,10})(?:[.,](\d{1,6}))?\s*$/.exec(text);
  if (!match) return null;
  const scaled = Number(match[1]) * UNIT_SCALE + Number((match[2] ?? '').padEnd(6, '0') || '0');
  return scaled > 0 && Number.isSafeInteger(scaled) && scaled <= MAX_QUANTITY ? scaled : null;
}

/** "12", "0.5", "1.234567": scaled units as a decimal without trailing zeros. */
export function formatQuantity(scaled: number): string {
  const whole = Math.floor(scaled / UNIT_SCALE);
  const fraction = String(scaled % UNIT_SCALE).padStart(6, '0').replace(/0+$/, '');
  return fraction === '' ? String(whole) : `${whole}.${fraction}`;
}

/** The worth of `quantity` scaled units at `price` per unit, rounded half up. */
export function valueOf(quantity: number, price: Money): Money {
  const product = BigInt(quantity) * BigInt(price);
  return Number((product * 2n + UNIT_SCALE_BIG) / (UNIT_SCALE_BIG * 2n));
}

/** The price per unit implied by paying `amount` for `quantity` scaled units, rounded half up. */
export function unitPrice(amount: Money, quantity: number): Money {
  if (quantity <= 0) return 0;
  const scaled = BigInt(amount) * UNIT_SCALE_BIG;
  return Number((scaled * 2n + BigInt(quantity)) / (BigInt(quantity) * 2n));
}

/** Parses a target percentage such as "25" or "12.5" into basis points. */
export function parseTargetPercent(text: string): number | null {
  const match = /^\s*(\d{1,3})(?:[.,](\d{1,2}))?\s*%?\s*$/.exec(text);
  if (!match) return null;
  const bps = Number(match[1]) * 100 + Number((match[2] ?? '').padEnd(2, '0') || '0');
  return bps <= 10_000 ? bps : null;
}

function fail(error: string | null): void {
  if (error !== null) throw new Error(error);
}

// ---------------------------------------------------------------- holdings

export type HoldingDraft = Omit<Holding, 'id'>;

export function holdingError(ledger: Ledger, draft: HoldingDraft, id?: string): string | null {
  const name = draft.name.trim();
  if (name === '') return 'Give the holding a name.';
  if (name.length > MAX_TEXT) return `Keep the name under ${MAX_TEXT} characters.`;
  if (draft.symbol.trim().length > 12) return 'Keep the symbol under 12 characters.';
  if (!ASSET_CLASSES.some((item) => item.value === draft.assetClass)) return 'Choose a kind of asset.';
  if (ledger.holdings.some((holding) => holding.id !== id && holding.name.toLowerCase() === name.toLowerCase())) {
    return 'Another holding already has that name.';
  }
  if (draft.targetBps !== undefined) {
    if (!Number.isInteger(draft.targetBps) || draft.targetBps < 0 || draft.targetBps > 10_000) return 'The target must be 0 to 100%.';
    const others = ledger.holdings.reduce((total, holding) => total + (holding.id === id ? 0 : (holding.targetBps ?? 0)), 0);
    if (others + draft.targetBps > 10_000) return 'The targets of all holdings add up to more than 100%.';
  }
  return null;
}

function cleanHolding(draft: HoldingDraft): HoldingDraft {
  const holding: HoldingDraft = { name: draft.name.trim(), symbol: draft.symbol.trim().toUpperCase(), assetClass: draft.assetClass };
  if (draft.targetBps !== undefined) holding.targetBps = draft.targetBps;
  return holding;
}

export function addHolding(ledger: Ledger, draft: HoldingDraft, id: string): Ledger {
  fail(holdingError(ledger, draft));
  return { ...ledger, holdings: [...ledger.holdings, { id, ...cleanHolding(draft) }] };
}

export function editHolding(ledger: Ledger, id: string, draft: HoldingDraft): Ledger {
  fail(holdingError(ledger, draft, id));
  return { ...ledger, holdings: ledger.holdings.map((holding) => (holding.id === id ? { id, ...cleanHolding(draft) } : holding)) };
}

/** Removes a holding with all its trades and quotes. */
export function deleteHolding(ledger: Ledger, id: string): Ledger {
  return {
    ...ledger,
    holdings: ledger.holdings.filter((holding) => holding.id !== id),
    trades: ledger.trades.filter((trade) => trade.holdingId !== id),
    quotes: ledger.quotes.filter((quote) => quote.holdingId !== id),
  };
}

// ---------------------------------------------------------------- trades

export type TradeDraft = Omit<Trade, 'id'>;

/** Checks one trade on its own, then that the holding never sells more than it holds. */
export function tradeError(ledger: Ledger, draft: TradeDraft, id?: string): string | null {
  if (!ledger.holdings.some((holding) => holding.id === draft.holdingId)) return 'Choose a holding.';
  if (!isDayKey(draft.date)) return 'Enter the date as YYYY-MM-DD.';
  if (!Number.isSafeInteger(draft.amount) || draft.amount <= 0 || draft.amount > MAX_AMOUNT) return 'Enter the amount.';
  if (!Number.isSafeInteger(draft.fee) || draft.fee < 0 || draft.fee > MAX_AMOUNT) return 'The fee cannot be negative.';
  if (draft.kind === 'dividend') {
    if (draft.quantity !== 0) return 'A dividend has no units.';
  } else if (!Number.isSafeInteger(draft.quantity) || draft.quantity <= 0 || draft.quantity > MAX_QUANTITY) {
    return 'Enter how many units.';
  }
  if (draft.kind === 'sell' && draft.fee > draft.amount) return 'The fee is more than the sale brought in.';
  const trades = [...ledger.trades.filter((trade) => trade.id !== id), { id: id ?? '(new)', ...draft }];
  const replay = replayLots(trades.filter((trade) => trade.holdingId === draft.holdingId));
  return replay.ok ? null : replay.error;
}

export function addTrade(ledger: Ledger, draft: TradeDraft, id: string): Ledger {
  fail(tradeError(ledger, draft));
  return { ...ledger, trades: [...ledger.trades, { id, ...draft }] };
}

export function editTrade(ledger: Ledger, id: string, draft: TradeDraft): Ledger {
  fail(tradeError(ledger, draft, id));
  return { ...ledger, trades: ledger.trades.map((trade) => (trade.id === id ? { id, ...draft } : trade)) };
}

export function deleteTradeError(ledger: Ledger, id: string): string | null {
  const trade = ledger.trades.find((item) => item.id === id);
  if (trade === undefined) return null;
  const replay = replayLots(ledger.trades.filter((item) => item.holdingId === trade.holdingId && item.id !== id));
  return replay.ok ? null : 'Later sales need these units. Delete those first.';
}

export function deleteTrade(ledger: Ledger, id: string): Ledger {
  fail(deleteTradeError(ledger, id));
  return { ...ledger, trades: ledger.trades.filter((trade) => trade.id !== id) };
}

// ---------------------------------------------------------------- quotes

export function quoteError(ledger: Ledger, holdingId: string, date: DayKey, price: Money): string | null {
  if (!ledger.holdings.some((holding) => holding.id === holdingId)) return 'Choose a holding.';
  if (!isDayKey(date)) return 'Enter the date as YYYY-MM-DD.';
  if (!Number.isSafeInteger(price) || price <= 0 || price > MAX_AMOUNT) return 'Enter a price above zero.';
  return null;
}

/** Records a price; a second price for the same holding and day replaces the first. */
export function setQuote(ledger: Ledger, holdingId: string, date: DayKey, price: Money, id: string): Ledger {
  fail(quoteError(ledger, holdingId, date, price));
  const others = ledger.quotes.filter((quote) => !(quote.holdingId === holdingId && quote.date === date));
  const quote: Quote = { id, holdingId, date, price };
  return { ...ledger, quotes: [...others, quote] };
}

export function deleteQuote(ledger: Ledger, id: string): Ledger {
  return { ...ledger, quotes: ledger.quotes.filter((quote) => quote.id !== id) };
}

/**
 * The price of a holding on `date`: the latest quote on or before it, or
 * failing that the price paid or received in the latest trade. Null when
 * neither exists.
 */
export function priceOn(ledger: Pick<Ledger, 'quotes' | 'trades'>, holdingId: string, date: DayKey): { price: Money; date: DayKey; from: 'quote' | 'trade' } | null {
  let best: { price: Money; date: DayKey; from: 'quote' | 'trade' } | null = null;
  for (const quote of ledger.quotes) {
    if (quote.holdingId === holdingId && quote.date <= date && (best === null || quote.date > best.date)) {
      best = { price: quote.price, date: quote.date, from: 'quote' };
    }
  }
  for (const trade of ledger.trades) {
    if (trade.holdingId !== holdingId || trade.kind === 'dividend' || trade.date > date) continue;
    // A quote on the same day wins over a trade.
    if (best === null || trade.date > best.date) best = { price: unitPrice(trade.amount, trade.quantity), date: trade.date, from: 'trade' };
  }
  return best;
}
