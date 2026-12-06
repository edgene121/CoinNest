import { useState } from 'react';
import { Text, View } from 'react-native';

import { formatDay, formatShortMonth } from '../../domain/date';
import { overduePlanned, setBudgetSpending, setThreshold } from '../../domain/forecast/planned';
import { DEFAULT_HORIZON, Forecast, HORIZONS, LowBalanceWarning, lowBalanceWarnings, monthlyOutlook, projectForecast, sampleTotals } from '../../domain/forecast/project';
import { Ledger } from '../../domain/model';
import { amountToInput } from '../../domain/money';
import { Bar, Button, Card, Choice, ErrorText, Field, Heading, Row, Screen, text } from '../components';
import type { Open } from '../Shell';
import { colors, useMoney } from '../theme';
import { LedgerApi } from '../useLedger';
import { parseBalance } from './ReconcileScreen';
import { currencyFor } from './TemplateForm';

const BUDGET_OPTIONS = [
  { value: 'yes', label: 'Include' },
  { value: 'no', label: 'Leave out' },
] as const;

/** "Checking drops to -$20.00 on Wed, Apr 1 after Landlord. Move $20.00 from Savings before then." */
export function describeWarning(ledger: Ledger, warning: LowBalanceWarning, formatIn: (amount: number, code: string | undefined) => string, currency: string): string {
  const name = (id: string) => ledger.accounts.find((account) => account.id === id)?.name ?? '?';
  const causes = warning.causes.map((event) => event.label);
  const after = causes.length === 0 ? '' : ` after ${causes.slice(0, 2).join(', ')}${causes.length > 2 ? ` and ${causes.length - 2} more` : ''}`;
  const below = warning.threshold === 0 ? '' : ` (below ${formatIn(warning.threshold, currency)})`;
  const cover =
    warning.coverFrom === undefined
      ? ` Find ${formatIn(warning.shortfall, currency)} before then.`
      : ` Move ${formatIn(warning.shortfall, currency)} from ${name(warning.coverFrom)} before then.`;
  return `${name(warning.accountId)} drops to ${formatIn(warning.balance, currency)}${below} on ${formatDay(warning.date)}${after}.${cover}`;
}

interface Props {
  api: LedgerApi;
  ledger: Ledger;
  open: Open;
  onDone: () => void;
}

export function ForecastScreen({ api, ledger, open, onDone }: Props) {
  const { format, formatIn, currencyOf } = useMoney();
  const [horizon, setHorizon] = useState<number>(DEFAULT_HORIZON);
  const [editing, setEditing] = useState<string | null>(null);
  const forecast = projectForecast(ledger, api.today, horizon);
  const warnings = lowBalanceWarnings(forecast);
  const outlook = monthlyOutlook(ledger, forecast);
  const samples = sampleTotals(ledger, forecast, 13);
  const sampleMax = Math.max(1, ...samples.map((sample) => Math.abs(sample.total)));
  const overdue = overduePlanned(ledger, api.today);
  const upcoming = forecast.events.filter((event) => event.source !== 'budget').slice(0, 40);
  const name = (id: string) => ledger.accounts.find((account) => account.id === id)?.name ?? '?';
  const currencyOfAccount = (id: string) => forecast.accounts.find((account) => account.accountId === id)?.currency;

  return (
    <Screen>
      <View style={text.spread}>
        <Heading>Cash flow forecast</Heading>
        <Button label="Done" quiet onPress={onDone} />
      </View>
      <Choice
        label="Look ahead"
        options={HORIZONS.map((days) => ({ value: String(days), label: `${days} days` }))}
        value={String(horizon)}
        onChange={(value) => setHorizon(Number(value))}
      />
      <Choice
        label="Money assigned to envelopes"
        options={BUDGET_OPTIONS}
        value={ledger.forecast.budgetSpending ? 'yes' : 'no'}
        onChange={(value) => api.change((data) => setBudgetSpending(data, value === 'yes'))}
      />
      <Text style={text.muted}>
        {ledger.forecast.budgetSpending
          ? 'Counts what is left in each envelope as spending, spread over the rest of the month.'
          : 'Only recurring, planned and future-dated transactions count.'}
      </Text>
      {forecast.missingRates.length > 0 && (
        <Text style={text.error}>No exchange rate for {forecast.missingRates.join(', ')}: some budgeted spending is left out.</Text>
      )}

      <Card>
        <Text style={text.muted}>Warnings</Text>
        {warnings.length === 0 ? (
          <Text style={text.body}>No account drops below what it should keep in the next {horizon} days.</Text>
        ) : (
          warnings.map((warning) => (
            <Text key={warning.accountId} style={text.error} accessibilityLiveRegion="polite">
              {describeWarning(ledger, warning, formatIn, currencyOfAccount(warning.accountId) ?? ledger.settings.currency)}
            </Text>
          ))
        )}
      </Card>

      {overdue.length > 0 && (
        <Card>
          <Text style={text.muted}>Planned items that are due</Text>
          {overdue.map((item) => (
            <Row
              key={item.id}
              title={item.note || (item.kind === 'income' ? 'Planned income' : 'Planned spending')}
              detail={`${formatDay(item.date)} · record it or move the date`}
              amount={item.kind === 'income' ? item.amount : -item.amount}
              currency={currencyOfAccount(item.accountId)}
              signed
              onPress={() => open({ name: 'planned', id: item.id })}
            />
          ))}
        </Card>
      )}

      <Card>
        <Text style={text.muted}>Balance of {ledger.settings.currency} accounts</Text>
        {samples.map((sample) => (
          <View key={sample.date} style={{ gap: 2 }}>
            <View style={text.spread}>
              <Text style={text.body}>{formatDay(sample.date)}</Text>
              <Text style={sample.total < 0 ? text.error : text.body}>{format(sample.total)}</Text>
            </View>
            <Bar value={Math.abs(sample.total)} max={sampleMax} color={sample.total < 0 ? colors.danger : colors.accent} />
          </View>
        ))}
      </Card>

      <Card>
        <Text style={text.muted}>Accounts</Text>
        {forecast.accounts.map((account) => (
          <AccountLine
            key={account.accountId}
            api={api}
            ledger={ledger}
            projection={account}
            editing={editing === account.accountId}
            onEdit={(on) => setEditing(on ? account.accountId : null)}
            currencyOf={currencyOf}
          />
        ))}
      </Card>

      {outlook.length > 0 && (
        <Card>
          <Text style={text.muted}>By month</Text>
          {outlook.map((row) => (
            <Row
              key={row.month}
              title={formatShortMonth(row.month)}
              detail={[
                `in ${format(row.income)}`,
                row.recurring > 0 ? `recurring ${format(row.recurring)}` : '',
                row.scheduled > 0 ? `entered ${format(row.scheduled)}` : '',
                row.planned > 0 ? `planned ${format(row.planned)}` : '',
                row.budget > 0 ? `budgeted ${format(row.budget)}` : '',
              ]
                .filter((part) => part !== '')
                .join(' · ')}
              amount={row.net}
              signed
              colored
            />
          ))}
        </Card>
      )}

      <View style={text.spread}>
        <Heading>Coming up</Heading>
        <Button label="Plan an item" onPress={() => open({ name: 'planned' })} />
      </View>
      {upcoming.length === 0 && <Text style={text.muted}>Nothing recurring, planned or entered ahead in this period.</Text>}
      {upcoming.map((event, index) => {
        const effect = event.effects.find((item) => item.delta < 0) ?? event.effects[0];
        const where = event.effects.length > 1 ? event.effects.map((item) => name(item.accountId)).join(' → ') : name(effect.accountId);
        return (
          <Row
            key={`${event.sourceId}${event.date}${index}`}
            title={event.label}
            detail={`${formatDay(event.date)} · ${where} · ${event.source}`}
            amount={event.effects.length > 1 ? -effect.delta : effect.delta}
            currency={currencyOfAccount(effect.accountId)}
            signed={event.effects.length === 1}
            onPress={
              event.source === 'planned'
                ? () => open({ name: 'planned', id: event.sourceId })
                : event.source === 'recurring'
                  ? () => open({ name: 'recurring', id: event.sourceId })
                  : () => open({ name: 'transaction', id: event.sourceId })
            }
          />
        );
      })}
    </Screen>
  );
}

function AccountLine(props: {
  api: LedgerApi;
  ledger: Ledger;
  projection: Forecast['accounts'][number];
  editing: boolean;
  onEdit: (on: boolean) => void;
  currencyOf: ReturnType<typeof useMoney>['currencyOf'];
}) {
  const { api, ledger, projection, editing, onEdit, currencyOf } = props;
  const { formatIn } = useMoney();
  const currency = currencyFor(ledger, currencyOf, projection.accountId);
  const [input, setInput] = useState(projection.threshold === null ? '' : amountToInput(projection.threshold, currency));
  const [error, setError] = useState<string | null>(null);
  const account = ledger.accounts.find((item) => item.id === projection.accountId)!;
  const low = projection.threshold !== null && projection.lowest.balance < projection.threshold;

  function save(amount: number | null) {
    const failure = api.change((data) => setThreshold(data, account.id, amount));
    if (failure !== null) return setError(failure);
    onEdit(false);
  }

  return (
    <View style={{ gap: 6 }}>
      <Row
        title={account.name}
        detail={[
          `now ${formatIn(projection.start, projection.currency)}`,
          `lowest ${formatIn(projection.lowest.balance, projection.currency)} on ${formatDay(projection.lowest.date)}`,
          projection.threshold === null ? 'no warning' : `warn below ${formatIn(projection.threshold, projection.currency)}`,
        ].join(' · ')}
        amount={projection.end}
        currency={projection.currency}
        colored={low}
        accessibilityLabel={`${account.name}, ${formatIn(projection.end, projection.currency)} at the end. Change warning`}
        onPress={() => onEdit(!editing)}
      />
      {editing && (
        <View style={{ gap: 6 }}>
          <Field label={`Warn below (${currency.code})`} value={input} onChangeText={setInput} keyboardType="numbers-and-punctuation" />
          <ErrorText>{error}</ErrorText>
          <View style={text.wrap}>
            <Button
              label="Save warning"
              quiet
              onPress={() => {
                const parsed = parseBalance(input, currency);
                if (!parsed.ok) return setError(parsed.error);
                save(parsed.amount);
              }}
            />
            <Button label="Use default" quiet onPress={() => save(null)} />
          </View>
        </View>
      )}
    </View>
  );
}
