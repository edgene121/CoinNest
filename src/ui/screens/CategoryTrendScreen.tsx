/** One envelope month by month, with figures to set next month's amount from. */
import { useState } from 'react';
import { Text, View } from 'react-native';

import { setAssignment } from '../../domain/budget';
import { MonthKey, addMonths, formatMonth, formatShortMonth } from '../../domain/date';
import { Ledger } from '../../domain/model';
import { SUGGESTION_COVERAGE, categoryTrend } from '../../domain/trends';
import { Bar, Button, Card, Choice, ErrorText, Heading, Row, Screen, text } from '../components';
import { colors, useMoney } from '../theme';
import { LedgerApi } from '../useLedger';

interface Props {
  api: LedgerApi;
  ledger: Ledger;
  categoryId: string;
  month: MonthKey;
  onDone: () => void;
}

const RANGES = [
  { value: '6', label: '6 months' },
  { value: '12', label: '12 months' },
  { value: '24', label: '2 years' },
];

export function CategoryTrendScreen({ api, ledger, categoryId, month, onDone }: Props) {
  const { format } = useMoney();
  const [range, setRange] = useState('12');
  const [error, setError] = useState<string | null>(null);
  const category = ledger.categories.find((item) => item.id === categoryId);
  if (category === undefined) return null;
  const trend = categoryTrend(ledger, categoryId, month, Number(range));
  const max = Math.max(1, ...trend.months.flatMap((row) => [row.spent, row.assigned]));
  const next = addMonths(month, 1);
  const assignedNext = ledger.assignments[next]?.[categoryId] ?? 0;
  const direction =
    trend.slope === 0 ? 'Spending is flat.' : `Spending is ${trend.slope > 0 ? 'rising' : 'falling'} by about ${format(Math.abs(trend.slope))} a month.`;

  const assignSuggestion = () => setError(api.change((data) => setAssignment(data, next, categoryId, trend.suggestion)));

  return (
    <Screen>
      <View style={text.spread}>
        <Heading>{category.name}</Heading>
        <Button label="Done" quiet onPress={onDone} />
      </View>
      <Choice label="Months" options={RANGES} value={range} onChange={setRange} />

      <Card>
        {trend.months.length === 0 && <Text style={text.muted}>Nothing has happened in the budget yet.</Text>}
        <Row title="Average" detail={`over ${trend.months.length} month${trend.months.length === 1 ? '' : 's'}`} amount={trend.average} />
        <Row title="Median" amount={trend.median} />
        {trend.highest !== null && <Row title="Highest" detail={formatMonth(trend.highest.month)} amount={trend.highest.spent} />}
        {trend.months.length >= 2 && <Text style={text.body}>{direction}</Text>}
        <Text style={trend.overspentMonths > 0 ? text.error : text.muted}>
          Overspent at the end of {trend.overspentMonths} month{trend.overspentMonths === 1 ? '' : 's'}; spent more than assigned in{' '}
          {trend.overAssignedMonths}.
        </Text>
      </Card>

      {trend.months.length > 0 && (
        <Card>
          <Text style={text.title}>Suggested for {formatMonth(next)}</Text>
          <Text style={text.big}>{format(trend.suggestion)}</Text>
          <Text style={text.muted}>
            Enough for {trend.covered} of {trend.months.length} months (aiming for {SUGGESTION_COVERAGE}%). Assigned now: {format(assignedNext)}.
          </Text>
          <ErrorText>{error}</ErrorText>
          <Button
            label={`Assign ${format(trend.suggestion)} to ${formatMonth(next)}`}
            disabled={assignedNext === trend.suggestion}
            onPress={assignSuggestion}
          />
        </Card>
      )}

      <Card>
        <Text style={text.title}>Month by month</Text>
        {[...trend.months].reverse().map((row) => (
          <View key={row.month} style={{ gap: 4 }}>
            <Row
              title={formatShortMonth(row.month)}
              detail={`Assigned ${format(row.assigned)} · left ${format(row.available)}`}
              amount={row.spent}
            />
            <Bar value={row.spent} max={max} color={row.available < 0 ? colors.danger : colors.accent} />
            <Bar value={row.assigned} max={max} color={colors.muted} />
          </View>
        ))}
      </Card>
    </Screen>
  );
}
