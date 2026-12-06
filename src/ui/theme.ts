import { createContext, useContext } from 'react';

import { Currency, CURRENCIES, Money, formatMoney } from '../domain/money';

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

/** Formats amounts in the ledger's currency. */
export function useMoney(): { currency: Currency; format: (amount: Money, signed?: boolean) => string } {
  const currency = useContext(CurrencyContext);
  return { currency, format: (amount, signed = false) => formatMoney(amount, currency, { signed }) };
}

/** Color for an amount whose sign matters: negative is a warning, positive is good news. */
export function amountColor(amount: Money): string {
  return amount < 0 ? colors.danger : amount > 0 ? colors.positive : colors.muted;
}
