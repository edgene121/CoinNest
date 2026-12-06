import { Text, View } from 'react-native';

import { MonthKey, firstDayOf, formatDay, formatMonth, lastDayOf } from '../../domain/date';
import { unusualCategories, unusualTransactions } from '../../domain/insights/anomalies';
import { compareMonths } from '../../domain/insights/compare';
import { detectSubscriptions, recurringFor, yearlyTotal } from '../../domain/insights/subscriptions';
import { addRecurring } from '../../domain/ledger';
import { Ledger } from '../../domain/model';
import { formatShare } from '../../domain/money';
import { TransactionFilter } from '../../domain/transactions';
import { Button, Card, Heading, MonthSwitcher, Row, Screen, text } from '../components';
import type { Open } from '../Shell';
import { useMoney } from '../theme';
import { LedgerApi, newId } from '../useLedger';
import { currencyCode } from './TransactionsScreen';

const CADENCE_LABELS = { weekly: 'Every week', monthly: 'Every month', quarterly: 'Every 3 months', yearly: 'Every year' } as const;

interface Props {
  api: LedgerApi;
  ledger: Ledger;
  month: MonthKey;
  onMonth: (month: MonthKey) => void;
  open: Open;
  showActivity: (filter: TransactionFilter) => void;
  onDone: () => void;
}

export function InsightsScreen({ api, ledger, month, onMonth, open, showActivity, onDone }: Props) {
  const { format, formatIn } = useMoney();
  const comparison = compareMonths(ledger, month, api.today);
  const categories = unusualCategories(ledger, month);
  const payments = unusualTransactions(ledger, firstDayOf(month), lastDayOf(month));
  const subscriptions = detectSubscriptions(ledger, api.today);
  const active = subscriptions.filter((item) => item.active);
  const stopped = subscriptions.filter((item) => !item.active);
  const name = (id: string) => ledger.categories.find((category) => category.id === id)?.name ?? '?';
  const versus = (current: number, previous: number) =>
    current === previous ? 'same as before' : `${format(Math.abs(current - previous))} ${current > previous ? 'more' : 'less'} than ${format(previous)}`;
  const rate = (value: number | null) => (value === null ? 'no income' : formatShare(value));

  return (
    <Screen>
      <View style={text.spread}>
        <Heading>Insights</Heading>
        <Button label="Done" quiet onPress={onDone} />
      </View>
      <MonthSwitcher month={month} onChange={onMonth} />

      <Card>
        <Text style={text.muted}>
          Compared with {formatMonth(comparison.previousMonth)}
          {comparison.throughDay !== undefined ? `, both up to day ${comparison.throughDay}` : ''}
        </Text>
        <Row title="Income" detail={versus(comparison.income.current, comparison.income.previous)} amount={comparison.income.current} />
        <Row title="Spending" detail={versus(comparison.spending.current, comparison.spending.previous)} amount={comparison.spending.current} />
        <Row title="Kept" detail={`${rate(comparison.savingsRate.current)} of income, before ${rate(comparison.savingsRate.previous)}`} />
        {comparison.categories.slice(0, 8).map((row) => (
          <Row
            key={row.categoryId}
            title={name(row.categoryId)}
            detail={`${row.change >= 0 ? '▲' : '▼'} ${format(Math.abs(row.change))} · usually ${format(row.average)}`}
            amount={row.current}
            accessibilityLabel={`${name(row.categoryId)}, ${format(row.current)}, ${row.change >= 0 ? 'up' : 'down'} ${format(Math.abs(row.change))}. Show transactions`}
            onPress={() => showActivity({ categoryId: row.categoryId, from: firstDayOf(month), to: lastDayOf(month) })}
          />
        ))}
      </Card>

      <Card>
        <Text style={text.muted}>Unusual this month</Text>
        {categories.length === 0 && payments.length === 0 && <Text style={text.body}>Nothing stands out.</Text>}
        {categories.map((item) => (
          <Row
            key={item.categoryId}
            title={name(item.categoryId)}
            detail={item.isNew ? 'New spending: nothing in the months before' : `Usually about ${format(item.typical)}`}
            amount={item.spent}
            accessibilityLabel={`${name(item.categoryId)} is unusual: ${format(item.spent)}. Show transactions`}
            onPress={() => showActivity({ categoryId: item.categoryId, from: firstDayOf(month), to: lastDayOf(month) })}
          />
        ))}
        {payments.map(({ transaction, flag }) => (
          <Row
            key={transaction.id}
            title={transaction.payee}
            detail={`${formatDay(transaction.date)} · ${flag.kind === 'repeat' ? 'Same amount again within days: charged twice?' : `Usually ${format(flag.typical)}`}`}
            amount={-transaction.amount}
            currency={currencyCode(ledger, transaction.accountId)}
            signed
            onPress={() => open({ name: 'transaction', id: transaction.id })}
          />
        ))}
      </Card>

      <Card>
        <Text style={text.muted}>Subscriptions and regular bills</Text>
        {active.length === 0 && <Text style={text.body}>No regular payments found yet. They show up after a few payments to the same payee.</Text>}
        {active.length > 0 && <Text style={text.body}>About {format(yearlyTotal(active))} a year.</Text>}
        {active.map((item) => {
          const currency = currencyCode(ledger, item.accountId);
          const change = item.previousAmount === undefined ? '' : ` · was ${formatIn(item.previousAmount, currency)}`;
          return (
            <View key={item.key} style={{ gap: 4 }}>
              <Row
                title={item.payee}
                detail={`${CADENCE_LABELS[item.cadence]} · next ${formatDay(item.next)}${change}${item.ruleId !== undefined ? ' · recurring' : ''}`}
                amount={-item.amount}
                currency={currency}
                signed
              />
              {item.ruleId === undefined && (
                <Button
                  label="Track as recurring"
                  quiet
                  accessibilityLabel={`Track ${item.payee} as recurring`}
                  onPress={() => api.change((data) => addRecurring(data, recurringFor(data, item), newId('r')))}
                />
              )}
            </View>
          );
        })}
        {stopped.length > 0 && <Text style={text.muted}>May have stopped</Text>}
        {stopped.map((item) => (
          <Row key={item.key} title={item.payee} detail={`Last paid ${formatDay(item.last)}`} amount={-item.amount} currency={currencyCode(ledger, item.accountId)} signed />
        ))}
      </Card>

      <Button label="Export reports as CSV" quiet onPress={() => open({ name: 'export' })} />
    </Screen>
  );
}
