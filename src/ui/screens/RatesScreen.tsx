/** Exchange rates for accounts kept in other currencies. */
import { useState } from 'react';
import { Text, View } from 'react-native';

import { MissingRate, baseView, convertedBalances } from '../../domain/currency/convert';
import { deleteRate, findRate, formatRate, parseRate, setRate } from '../../domain/currency/rates';
import { formatDay } from '../../domain/date';
import { Ledger } from '../../domain/model';
import { CURRENCIES } from '../../domain/money';
import { Button, Card, Choice, ErrorText, Field, Heading, Row, Screen, text } from '../components';
import { LedgerApi, newId } from '../useLedger';

/** Currencies that need a rate, from the budget view and today's balances together. */
export function missingRates(ledger: Ledger, today: string): MissingRate[] {
  const byCurrency = new Map<string, MissingRate>();
  for (const item of [...baseView(ledger).missing, ...convertedBalances(ledger, today).missing]) {
    const known = byCurrency.get(item.currency);
    if (known === undefined || item.date < known.date) byCurrency.set(item.currency, { ...item, count: Math.max(item.count, known?.count ?? 0) });
  }
  return [...byCurrency.values()];
}

interface Props {
  api: LedgerApi;
  ledger: Ledger;
  onDone: () => void;
}

export function RatesScreen({ api, ledger, onDone }: Props) {
  const base = ledger.settings.currency;
  const missing = missingRates(ledger, api.today);
  const used = [...new Set(ledger.accounts.map((account) => account.currency).filter((code): code is string => code !== undefined && code !== base))];
  const [from, setFrom] = useState(missing[0]?.currency ?? used[0] ?? CURRENCIES.find((c) => c.code !== base)!.code);
  const [date, setDate] = useState(missing[0]?.date ?? api.today);
  const [value, setValue] = useState('');
  const [error, setError] = useState<string | null>(null);
  const current = findRate(ledger.rates, from, base, api.today);

  function save() {
    const rate = parseRate(value);
    if (rate === null) return setError('Enter the rate as a number above zero, with up to 8 decimals.');
    const failure = api.change((data) => setRate(data, { from, to: base, date: date.trim(), rate }, newId('rate')));
    if (failure !== null) return setError(failure);
    setValue('');
    setError(null);
  }

  return (
    <Screen>
      <View style={text.spread}>
        <Heading>Exchange rates</Heading>
        <Button label="Done" quiet onPress={onDone} />
      </View>
      <Text style={text.muted}>
        A rate applies from its date until a newer one. Transactions count in the budget at the rate on their date;
        balances count at today’s rate.
      </Text>
      {missing.map((item) => (
        <Text key={item.currency} style={text.error}>
          No {item.currency} rate on or before {formatDay(item.date)}: {item.count} item{item.count === 1 ? ' is' : 's are'} left out.
        </Text>
      ))}
      <Card>
        <Choice
          label={`1 unit of this currency in ${base}`}
          options={CURRENCIES.filter((c) => c.code !== base).map((c) => ({ value: c.code, label: c.code }))}
          value={from}
          onChange={setFrom}
        />
        {current !== null && (
          <Text style={text.muted}>
            Today: 1 {from} = {formatRate(current.rate)} {base}, from {formatDay(current.asOf)}
            {current.path.length > 2 ? ` via ${current.path[1]}` : ''}
          </Text>
        )}
        <Field label="Valid from (YYYY-MM-DD)" value={date} onChangeText={setDate} autoCapitalize="none" />
        <Field label={`Rate (${base} per ${from})`} value={value} onChangeText={setValue} keyboardType="decimal-pad" />
        <ErrorText>{error}</ErrorText>
        <Button label="Save rate" onPress={save} />
      </Card>
      {ledger.rates.length > 0 && (
        <Card>
          {[...ledger.rates]
            .sort((a, b) => (a.date === b.date ? a.from.localeCompare(b.from) : a.date < b.date ? 1 : -1))
            .map((rate) => (
              <View key={rate.id} style={text.spread}>
                <View style={text.fill}>
                  <Row title={`1 ${rate.from} = ${formatRate(rate.rate)} ${rate.to}`} detail={`from ${formatDay(rate.date)}`} />
                </View>
                <Button
                  label="Delete"
                  quiet
                  accessibilityLabel={`Delete rate ${rate.from} ${rate.to} of ${rate.date}`}
                  onPress={() => api.change((data) => deleteRate(data, rate.id))}
                />
              </View>
            ))}
        </Card>
      )}
    </Screen>
  );
}
