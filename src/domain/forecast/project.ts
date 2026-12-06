/**
 * Day-by-day balances for the next weeks, and warnings for accounts that are
 * projected to fall below the balance they should keep.
 */
import { DayKey, MonthKey, addDays, monthOf } from '../date';
import { accountCurrency } from '../currency/convert';
import { convertOn } from '../currency/rates';
import { Money } from '../money';
import { Ledger } from '../model';
import { balances } from '../transactions';
import { BudgetLine, ForecastEvent, forecastEvents } from './events';
import { thresholdFor } from './planned';

export const HORIZONS = [30, 60, 90] as const;
export const DEFAULT_HORIZON = 90;

export interface AccountProjection {
  accountId: string;
  currency: string;
  /** Balance at the end of today. */
  start: Money;
  /** Balance at the end of each forecast day, in the order of `Forecast.days`. */
  daily: Money[];
  end: Money;
  lowest: { date: DayKey; balance: Money };
  /** The balance to stay above, or null when the account has no warning. */
  threshold: Money | null;
}

export interface Forecast {
  today: DayKey;
  /** The forecast days: tomorrow up to the horizon. */
  days: DayKey[];
  accounts: AccountProjection[];
  events: ForecastEvent[];
  budgetLines: BudgetLine[];
  missingRates: string[];
}

export function projectForecast(ledger: Ledger, today: DayKey, horizon: number = DEFAULT_HORIZON): Forecast {
  if (!Number.isInteger(horizon) || horizon < 1 || horizon > 366) throw new Error('Forecast between 1 and 366 days ahead.');
  const to = addDays(today, horizon);
  const { events, budgetLines, missingRates } = forecastEvents(ledger, today, to);
  const days = Array.from({ length: horizon }, (_, index) => addDays(today, index + 1));
  const opening = balances(ledger, today);

  const changes = new Map<string, Map<DayKey, Money>>();
  for (const event of events) {
    for (const { accountId, delta } of event.effects) {
      const row = changes.get(accountId) ?? new Map<DayKey, Money>();
      row.set(event.date, (row.get(event.date) ?? 0) + delta);
      changes.set(accountId, row);
    }
  }

  const accounts = ledger.accounts
    .filter((account) => !account.closed)
    .map((account): AccountProjection => {
      const start = opening.get(account.id) ?? 0;
      const row = changes.get(account.id);
      let balance = start;
      let lowest = { date: today, balance: start };
      const daily = days.map((day) => {
        balance += row?.get(day) ?? 0;
        if (balance < lowest.balance) lowest = { date: day, balance };
        return balance;
      });
      return { accountId: account.id, currency: accountCurrency(ledger, account), start, daily, end: balance, lowest, threshold: thresholdFor(ledger, account) };
    });
  return { today, days, accounts, events, budgetLines, missingRates };
}

export interface LowBalanceWarning {
  accountId: string;
  /** The first day the balance is below the threshold. */
  date: DayKey;
  balance: Money;
  threshold: Money;
  /** What must be added before `date` to stay at or above the threshold for the whole forecast. */
  shortfall: Money;
  /** The events on `date` that push the balance under. */
  causes: ForecastEvent[];
  /** An account in the same currency that can spare the shortfall for the whole forecast. */
  coverFrom?: string;
}

export function lowBalanceWarnings(forecast: Forecast): LowBalanceWarning[] {
  const warnings: LowBalanceWarning[] = [];
  for (const account of forecast.accounts) {
    if (account.threshold === null) continue;
    const threshold = account.threshold;
    const index = account.daily.findIndex((balance) => balance < threshold);
    // An account already below its threshold today is warned about from tomorrow.
    if (index === -1) continue;
    const date = forecast.days[index];
    const shortfall = threshold - Math.min(...account.daily.slice(index));
    const coverFrom = forecast.accounts
      .filter((other) => other.accountId !== account.accountId && other.currency === account.currency)
      .map((other) => ({ id: other.accountId, spare: Math.min(other.start, ...other.daily) - (other.threshold ?? Infinity) }))
      .filter((other) => other.spare >= shortfall)
      .sort((a, b) => b.spare - a.spare || a.id.localeCompare(b.id))[0]?.id;
    warnings.push({
      accountId: account.accountId,
      date,
      balance: account.daily[index],
      threshold,
      shortfall,
      causes: forecast.events.filter((event) => event.date === date && event.effects.some((effect) => effect.accountId === account.accountId && effect.delta < 0)),
      ...(coverFrom !== undefined ? { coverFrom } : {}),
    });
  }
  return warnings.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.accountId.localeCompare(b.accountId)));
}

/** Money coming in and going out per month, in the budget currency, by where it comes from. */
export interface MonthOutlook {
  month: MonthKey;
  income: Money;
  scheduled: Money;
  recurring: Money;
  planned: Money;
  budget: Money;
  /** Income minus every outflow; transfers between the user's own accounts cancel out. */
  net: Money;
}

export function monthlyOutlook(ledger: Ledger, forecast: Forecast): MonthOutlook[] {
  const base = ledger.settings.currency;
  const currencyOf = new Map(forecast.accounts.map((account) => [account.accountId, account.currency]));
  const rows = new Map<MonthKey, MonthOutlook>();
  for (const event of forecast.events) {
    const month = monthOf(event.date);
    const row = rows.get(month) ?? { month, income: 0, scheduled: 0, recurring: 0, planned: 0, budget: 0, net: 0 };
    let total = 0;
    for (const effect of event.effects) {
      const currency = currencyOf.get(effect.accountId);
      if (currency === undefined) continue;
      total += convertOn(ledger, effect.delta, currency, base, forecast.today) ?? 0;
    }
    if (total > 0) row.income += total;
    else row[event.source] -= total;
    row.net += total;
    rows.set(month, row);
  }
  return [...rows.values()].sort((a, b) => (a.month < b.month ? -1 : 1));
}

/** The combined balance of the accounts in the budget currency, at most `points` evenly spaced samples, for a chart. */
export function sampleTotals(ledger: Ledger, forecast: Forecast, points: number): { date: DayKey; total: Money }[] {
  const base = ledger.settings.currency;
  const local = forecast.accounts.filter((account) => account.currency === base && ledger.accounts.find((item) => item.id === account.accountId)?.kind !== 'loan');
  const step = Math.max(1, Math.ceil(forecast.days.length / points));
  const samples: { date: DayKey; total: Money }[] = [];
  for (let index = step - 1; index < forecast.days.length; index += step) {
    samples.push({ date: forecast.days[index], total: local.reduce((sum, account) => sum + account.daily[index], 0) });
  }
  const lastIndex = forecast.days.length - 1;
  if (samples.at(-1)?.date !== forecast.days[lastIndex]) {
    samples.push({ date: forecast.days[lastIndex], total: local.reduce((sum, account) => sum + account.daily[lastIndex], 0) });
  }
  return samples;
}
