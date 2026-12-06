/**
 * Accounts may hold other currencies than the budget's. Two views convert them:
 *
 * - The budget view converts each transaction and opening balance at the rate on
 *   its own date, so the budget and income/spending reports never change when
 *   rates move later.
 * - Converted balances convert what each account holds at the rate on the day
 *   asked about, which is what the money is worth then (net worth).
 *
 * Anything without a known rate is left out and reported, never guessed.
 */
import { DayKey } from '../date';
import { Money } from '../money';
import { Account, Ledger, Transaction } from '../model';
import { rescaleSplits } from '../splits';
import { balances } from '../transactions';
import { convertOn } from './rates';

export function accountCurrency(ledger: Pick<Ledger, 'settings'>, account: Account | undefined): string {
  return account?.currency ?? ledger.settings.currency;
}

export function hasForeignAccounts(ledger: Pick<Ledger, 'accounts' | 'settings'>): boolean {
  return ledger.accounts.some((account) => accountCurrency(ledger, account) !== ledger.settings.currency);
}

/** A currency that needed converting on some day for which no rate is known. */
export interface MissingRate {
  currency: string;
  /** The earliest day a rate was needed for. */
  date: DayKey;
  /** How many transactions and opening balances were left out for want of it. */
  count: number;
}

function collectMissing() {
  const missing = new Map<string, MissingRate>();
  return {
    add(currency: string, date: DayKey) {
      const entry = missing.get(currency);
      if (entry === undefined) missing.set(currency, { currency, date, count: 1 });
      else {
        entry.count++;
        if (date < entry.date) entry.date = date;
      }
    },
    list: () => [...missing.values()].sort((a, b) => a.currency.localeCompare(b.currency)),
  };
}

export interface BaseView {
  /** The ledger with every amount in the budget currency; transfers keep only their sending side. */
  ledger: Ledger;
  missing: MissingRate[];
}

const views = new WeakMap<Ledger, BaseView>();

/** The ledger as the budget sees it, with every amount in the budget currency. Cached per ledger. */
export function baseView(ledger: Ledger): BaseView {
  if (!hasForeignAccounts(ledger)) return { ledger, missing: [] };
  const cached = views.get(ledger);
  if (cached !== undefined) return cached;

  const base = ledger.settings.currency;
  const currencyOf = new Map(ledger.accounts.map((account) => [account.id, accountCurrency(ledger, account)]));
  const missing = collectMissing();
  const convert = (amount: Money, from: string, date: DayKey): Money | null => {
    const result = convertOn(ledger, amount, from, base, date);
    if (result === null) missing.add(from, date);
    return result;
  };

  const accounts = ledger.accounts.map((account) => {
    const currency = currencyOf.get(account.id)!;
    if (currency === base) return account;
    return { ...account, currency: undefined, openingBalance: convert(account.openingBalance, currency, account.openedOn) ?? 0 };
  });
  const transactions: Transaction[] = [];
  for (const transaction of ledger.transactions) {
    const currency = currencyOf.get(transaction.accountId)!;
    if (currency === base && transaction.toAmount === undefined) {
      transactions.push(transaction);
      continue;
    }
    const amount = convert(transaction.amount, currency, transaction.date);
    if (amount === null) continue;
    const { toAmount: _dropped, ...rest } = transaction;
    // Split parts are spread over the converted total so they still add up exactly.
    transactions.push(rest.splits === undefined ? { ...rest, amount } : { ...rest, amount, splits: rescaleSplits(rest.splits, amount) });
  }
  const view = { ledger: { ...ledger, accounts, transactions }, missing: missing.list() };
  views.set(ledger, view);
  return view;
}

export interface ConvertedBalance {
  currency: string;
  /** In the account's own currency. */
  native: Money;
  /** In the budget currency at the day's rate; null without a rate. */
  converted: Money | null;
}

export interface ConvertedBalances {
  accounts: Map<string, ConvertedBalance>;
  /** Sum of the converted balances that could be converted. */
  total: Money;
  assets: Money;
  debts: Money;
  missing: MissingRate[];
}

/** What every account holds on `date` (end of day), and its worth in the budget currency then. */
export function convertedBalances(ledger: Ledger, date: DayKey): ConvertedBalances {
  const missing = collectMissing();
  const accounts = new Map<string, ConvertedBalance>();
  let assets = 0;
  let debts = 0;
  for (const [id, native] of balances(ledger, date)) {
    const currency = accountCurrency(ledger, ledger.accounts.find((account) => account.id === id));
    const converted = convertOn(ledger, native, currency, ledger.settings.currency, date);
    if (converted === null) missing.add(currency, date);
    else if (converted > 0) assets += converted;
    else debts -= converted;
    accounts.set(id, { currency, native, converted });
  }
  return { accounts, total: assets - debts, assets, debts, missing: missing.list() };
}
