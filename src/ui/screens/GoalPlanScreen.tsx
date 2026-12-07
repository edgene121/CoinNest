/** What-if planning for one savings goal: pace, interest and the monthly amount needed. */
import { useState } from 'react';
import { Text, View } from 'react-native';

import { computeBudget } from '../../domain/budget';
import { parseRate } from '../../domain/debts/amortization';
import { addMonths, formatMonth, formatShortMonth, monthOf } from '../../domain/date';
import { goalOutlook, projectSavings } from '../../domain/goalPlan';
import { Ledger } from '../../domain/model';
import { amountToInput, parseAmount } from '../../domain/money';
import { Bar, Button, Card, ErrorText, Field, Heading, Row, Screen, text } from '../components';
import { colors, useMoney } from '../theme';

interface Props {
  ledger: Ledger;
  id: string;
  today: string;
  onDone: () => void;
}

export function GoalPlanScreen({ ledger, id, today, onDone }: Props) {
  const { currency, format } = useMoney();
  const goal = ledger.goals.find((item) => item.id === id);
  const month = monthOf(today);
  const budget = computeBudget(ledger, month);
  const [rate, setRate] = useState('0');
  const aprBps = parseRate(rate);
  const outlook = goal === undefined ? null : goalOutlook(ledger, goal, budget, aprBps ?? 0);
  const [monthly, setMonthly] = useState(outlook === null || outlook.average === 0 ? '' : amountToInput(outlook.average, currency));

  if (goal === undefined || outlook === null) return null;
  const parsed = monthly.trim() === '' ? null : parseAmount(monthly, currency);
  const projection = parsed !== null && parsed.ok && aprBps !== null ? projectSavings(outlook.saved, goal.target, parsed.amount, aprBps, addMonths(month, 1)) : null;
  const shown = projection?.rows.slice(0, 12) ?? [];

  return (
    <Screen>
      <View style={text.spread}>
        <Heading>{goal.name}</Heading>
        <Button label="Done" quiet onPress={onDone} />
      </View>
      <Card>
        <Text style={text.big}>{format(outlook.saved)}</Text>
        <Bar value={outlook.saved} max={goal.target} color={outlook.saved >= goal.target ? colors.positive : colors.accent} />
        <Text style={text.muted}>
          of {format(goal.target)}
          {goal.targetMonth !== undefined ? ` by ${formatMonth(goal.targetMonth)}` : ''}
        </Text>
        <Text style={text.body}>
          Recent pace: {format(outlook.average)} a month
          {outlook.atAverage.reachedIn === null
            ? outlook.average === 0
              ? ''
              : ', not enough to get there within fifty years'
            : outlook.atAverage.months === 0
              ? ''
              : `, reached ${formatMonth(outlook.atAverage.reachedIn)}`}
          .
        </Text>
        {outlook.monthsAhead !== null && outlook.atAverage.months !== 0 && (
          <Text style={outlook.monthsAhead < 0 ? text.error : text.muted}>
            {outlook.monthsAhead === 0
              ? 'Right on time.'
              : outlook.monthsAhead > 0
                ? `${outlook.monthsAhead} month${outlook.monthsAhead === 1 ? '' : 's'} early.`
                : `${-outlook.monthsAhead} month${outlook.monthsAhead === -1 ? '' : 's'} late.`}
          </Text>
        )}
        {outlook.neededForTarget !== null && outlook.neededForTarget > 0 && (
          <Text style={text.body}>
            To arrive by {formatMonth(goal.targetMonth!)}: {format(outlook.neededForTarget)} a month from {formatMonth(addMonths(month, 1))}.
          </Text>
        )}
      </Card>

      <Card>
        <Text style={text.title}>What if</Text>
        <Field label={`Each month (${currency.code})`} value={monthly} onChangeText={setMonthly} keyboardType="decimal-pad" />
        <ErrorText>{parsed !== null && !parsed.ok ? parsed.error : null}</ErrorText>
        <Field label="Interest on the savings (% a year)" value={rate} onChangeText={setRate} keyboardType="decimal-pad" />
        <ErrorText>{aprBps === null ? 'Enter the rate as a percentage, such as 3.5.' : null}</ErrorText>
        {projection !== null && (
          <>
            <Text style={text.body}>
              {projection.reachedIn === null
                ? 'This does not reach the target within fifty years.'
                : projection.months === 0
                  ? 'The target is already reached.'
                  : `Reached ${formatMonth(projection.reachedIn)}, after ${projection.months} month${projection.months === 1 ? '' : 's'}: ${format(projection.contributed)} paid in, ${format(projection.interest)} interest.`}
            </Text>
            {shown.map((row) => (
              <Row key={row.month} title={formatShortMonth(row.month)} detail={row.interest > 0 ? `+${format(row.interest)} interest` : undefined} amount={row.balance} />
            ))}
            {projection.rows.length > shown.length && <Text style={text.muted}>And {projection.rows.length - shown.length} more months.</Text>}
          </>
        )}
      </Card>
    </Screen>
  );
}
