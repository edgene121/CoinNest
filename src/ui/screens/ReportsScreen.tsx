import { Text, View } from 'react-native';

import { MonthKey, firstDayOf, formatShortMonth, lastDayOf } from '../../domain/date';
import { formatShare } from '../../domain/money';
import { Ledger } from '../../domain/model';
import { cashFlow, netWorthSeries, spendingByCategory, summarizeCashFlow, trailingMonths } from '../../domain/reports';
import { TransactionFilter } from '../../domain/transactions';
import { Bar, Button, Card, Heading, MonthSwitcher, Row, Screen, text } from '../components';
import type { Open } from '../Shell';
import { colors, useMoney } from '../theme';

interface Props {
  ledger: Ledger;
  month: MonthKey;
  onMonth: (month: MonthKey) => void;
  showActivity: (filter: TransactionFilter) => void;
  open: Open;
}

export function ReportsScreen({ ledger, month, onMonth, showActivity, open }: Props) {
  const { format } = useMoney();
  const spending = spendingByCategory(ledger, month);
  const half = trailingMonths(month, 6);
  const flow = cashFlow(ledger, half.from, half.to);
  const summary = summarizeCashFlow(flow);
  const flowMax = Math.max(1, ...flow.flatMap((row) => [row.income, row.spending]));
  const year = trailingMonths(month, 12);
  const worth = netWorthSeries(ledger, year.from, year.to);
  const worthMax = Math.max(1, ...worth.map((point) => Math.abs(point.netWorth)));
  const name = (id: string) => ledger.categories.find((category) => category.id === id)?.name ?? '?';

  return (
    <Screen>
      <MonthSwitcher month={month} onChange={onMonth} />
      <View style={text.wrap}>
        <Button label="Insights" quiet onPress={() => open({ name: 'insights' })} />
        <Button label="Daily spending" quiet onPress={() => open({ name: 'daily' })} />
        <Button label="Financial health" quiet onPress={() => open({ name: 'health' })} />
        <Button label="Year in review" quiet onPress={() => open({ name: 'review' })} />
        <Button label="Tags" quiet onPress={() => open({ name: 'tags' })} />
        <Button label="Export CSV" quiet onPress={() => open({ name: 'export' })} />
      </View>
      <Card>
        <Heading>Spending by category</Heading>
        {spending.length === 0 && <Text style={text.muted}>No spending this month.</Text>}
        {spending.map((row) => (
          <View key={row.categoryId} style={{ gap: 4 }}>
            <Row
              title={name(row.categoryId)}
              detail={formatShare(row.share)}
              amount={row.spent}
              accessibilityLabel={`${name(row.categoryId)}, ${format(row.spent)}, ${formatShare(row.share)}. Show transactions`}
              onPress={() => showActivity({ categoryId: row.categoryId, from: firstDayOf(month), to: lastDayOf(month) })}
            />
            <Bar value={row.share} max={spending[0].share} />
          </View>
        ))}
      </Card>

      <Card>
        <Heading>Income and spending</Heading>
        <Text style={text.muted}>
          Six months: average income {format(summary.averageIncome)}, average spending {format(summary.averageSpending)}
          {summary.savingsRate !== null ? `, saved ${formatShare(summary.savingsRate)} of income` : ''}.
        </Text>
        {flow.map((row) => (
          <View key={row.month} style={{ gap: 4 }}>
            <View style={text.spread}>
              <Text style={text.body}>{formatShortMonth(row.month)}</Text>
              <Text style={text.muted}>
                in {format(row.income)} · out {format(row.spending)} · net {format(row.net, true)}
              </Text>
            </View>
            <Bar value={row.income} max={flowMax} color={colors.positive} />
            <Bar value={row.spending} max={flowMax} color={colors.danger} />
          </View>
        ))}
      </Card>

      <Card>
        <Heading>Net worth</Heading>
        {worth.map((point) => (
          <View key={point.month} style={{ gap: 4 }}>
            <View style={text.spread}>
              <Text style={text.body}>{formatShortMonth(point.month)}</Text>
              <Text style={text.muted}>
                {format(point.netWorth)}
                {point.debts > 0 ? ` (owes ${format(point.debts)})` : ''}
              </Text>
            </View>
            <Bar value={Math.abs(point.netWorth)} max={worthMax} color={point.netWorth < 0 ? colors.danger : colors.accent} />
          </View>
        ))}
      </Card>
    </Screen>
  );
}
