import { createContext, useContext } from 'react';

import { Currency, CURRENCIES, Money, findCurrency, formatMoney } from '../domain/money';

export const colors = {
  background: '#0f1513',
  surface: '#18211e',
  raised: '#22302b',
  border: '#33453e',
  text: '#eef5f1',
  muted: '#9fb3aa',
  accent: '#4fd1a5',
  onAccent: '#08201a',
  positive: '#6fdc9c',
  danger: '#ff7b72',
};

/** Smallest comfortable touch target, in density-independent pixels. */
export const TOUCH = 48;

const CurrencyContext = createContext<Currency>(CURRENCIES[0]);
export const CurrencyProvider = CurrencyContext.Provider;

export interface MoneyFormat {
  /** The budget currency. */
  currency: Currency;
  /** Formats an amount in the budget currency. */
  format: (amount: Money, signed?: boolean) => string;
  /** Formats an amount in another currency, by code; the budget currency when the code is unknown. */
  formatIn: (amount: Money, code: string | undefined, signed?: boolean) => string;
  /** The currency for a code, falling back to the budget currency. */
  currencyOf: (code: string | undefined) => Currency;
}

/** Formats amounts in the ledger's currency, or in an account's own. */
export function useMoney(): MoneyFormat {
  const currency = useContext(CurrencyContext);
  const currencyOf = (code: string | undefined) => (code === undefined ? undefined : findCurrency(code)) ?? currency;
  return {
    currency,
    currencyOf,
    format: (amount, signed = false) => formatMoney(amount, currency, { signed }),
    formatIn: (amount, code, signed = false) => formatMoney(amount, currencyOf(code), { signed }),
  };
}

/** Color for an amount whose sign matters: negative is a warning, positive is good news. */
export function amountColor(amount: Money): string {
  return amount < 0 ? colors.danger : amount > 0 ? colors.positive : colors.muted;
}
