import { Text, View } from 'react-native';

import { computeBudget } from '../../domain/budget';
import { DayKey, formatDay, formatMonth, monthOf } from '../../domain/date';
import { lowBalanceWarnings, projectForecast } from '../../domain/forecast/project';
import { GOAL_STATUS_LABELS, goalProgress } from '../../domain/goals';
import { Ledger } from '../../domain/model';
import { describeFrequency, describeNext, upcoming } from '../../domain/recurring';
import { Bar, Button, Card, Heading, Row, Screen, text } from '../components';
import type { Open } from '../Shell';
import { colors, useMoney } from '../theme';
import { describeWarning } from './ForecastScreen';
import { currencyCode, describeTransaction, signedAmount } from './TransactionsScreen';

export function PlanScreen({ ledger, today, open }: { ledger: Ledger; today: DayKey; open: Open }) {
  const { format, formatIn } = useMoney();
  const budget = computeBudget(ledger, monthOf(today));
  const soon = upcoming(ledger, today, 30);
  const forecast = ledger.accounts.length > 0 ? projectForecast(ledger, today) : null;
  const warnings = forecast === null ? [] : lowBalanceWarnings(forecast);

  return (
    <Screen>
      {forecast !== null && (
        <Card>
          <View style={text.spread}>
            <Text style={[text.body, text.fill]}>Next 90 days</Text>
            <Button label="Forecast" quiet onPress={() => open({ name: 'forecast' })} />
          </View>
          {warnings.length === 0 ? (
            <Text style={text.muted}>No account is expected to run low.</Text>
          ) : (
            <Text style={text.error}>
              {describeWarning(ledger, warnings[0], formatIn, forecast.accounts.find((account) => account.accountId === warnings[0].accountId)!.currency)}
              {warnings.length > 1 ? ` ${warnings.length - 1} more warning${warnings.length > 2 ? 's' : ''}.` : ''}
            </Text>
          )}
        </Card>
      )}
      <View style={text.spread}>
        <Heading>Savings goals</Heading>
        <Button label="Add goal" onPress={() => open({ name: 'goal' })} />
      </View>
      {ledger.goals.length === 0 && <Text style={text.muted}>Goals save up in an envelope, such as Vacation, by a month you choose.</Text>}
      {ledger.goals.map((goal) => {
        const progress = goalProgress(goal, budget);
        const lines = [
          `${format(progress.saved)} of ${format(goal.target)}`,
          goal.targetMonth !== undefined ? `by ${formatMonth(goal.targetMonth)}` : '',
          progress.monthlyNeeded !== null && progress.status !== 'overdue' ? `${format(progress.monthlyNeeded)} a month` : '',
        ].filter((line) => line !== '');
        return (
          <Card key={goal.id}>
            <Row title={goal.name} detail={lines.join(' · ')} accessibilityLabel={`Edit goal ${goal.name}`} onPress={() => open({ name: 'goal', id: goal.id })} />
            <Bar value={progress.saved} max={goal.target} color={progress.status === 'reached' ? colors.positive : colors.accent} />
            <Text style={progress.status === 'behind' || progress.status === 'overdue' ? text.error : text.muted}>
              {GOAL_STATUS_LABELS[progress.status]}
              {progress.neededThisMonth > 0 ? `: assign ${format(progress.neededThisMonth)} this month` : ''}
            </Text>
            <Button label="Plan" quiet accessibilityLabel={`Plan goal ${goal.name}`} onPress={() => open({ name: 'goal-plan', id: goal.id })} />
          </Card>
        );
      })}

      <View style={text.spread}>
        <Heading>Recurring</Heading>
        <View style={text.wrap}>
          <Button label="Bill calendar" quiet onPress={() => open({ name: 'bills' })} />
          <Button label="Add recurring" onPress={() => open({ name: 'recurring' })} />
        </View>
      </View>
      {ledger.recurring.length === 0 && <Text style={text.muted}>Rent, salary and subscriptions can be entered for you when they come due.</Text>}
      {ledger.recurring.map((rule) => {
        const { title } = describeTransaction(ledger, { ...rule.template, id: rule.id, date: rule.start });
        return (
          <Card key={rule.id}>
            <Row
              title={title}
              detail={`${describeFrequency(rule.frequency)} · ${describeNext(rule)}`}
              amount={signedAmount({ ...rule.template, id: rule.id, date: rule.start })}
              currency={currencyCode(ledger, rule.template.accountId)}
              signed={rule.template.kind !== 'transfer'}
              accessibilityLabel={`Edit recurring ${title}`}
              onPress={() => open({ name: 'recurring', id: rule.id })}
            />
          </Card>
        );
      })}
      {soon.length > 0 && (
        <Card>
          <Text style={text.muted}>Next 30 days</Text>
          {soon.map(({ rule, date }) => {
            const { title } = describeTransaction(ledger, { ...rule.template, id: rule.id, date });
            return <Row key={`${rule.id}${date}`} title={title} detail={formatDay(date)} amount={signedAmount({ ...rule.template, id: rule.id, date })} currency={currencyCode(ledger, rule.template.accountId)} />;
          })}
        </Card>
      )}

      <Card>
        <View style={text.spread}>
          <Text style={[text.body, text.fill]}>When could savings pay for a year of spending?</Text>
          <Button label="Independence" quiet onPress={() => open({ name: 'independence' })} />
        </View>
      </Card>

      <Heading>Setup</Heading>
      <View style={text.wrap}>
        <Button label="Import statement" quiet onPress={() => open({ name: 'import' })} />
        <Button label="Rules" quiet onPress={() => open({ name: 'rules' })} />
        <Button label="Tags" quiet onPress={() => open({ name: 'tags' })} />
        <Button label="Payees" quiet onPress={() => open({ name: 'payees' })} />
        <Button label="Categories" quiet onPress={() => open({ name: 'categories' })} />
        <Button label="Settings" quiet onPress={() => open({ name: 'settings' })} />
      </View>
    </Screen>
  );
}
