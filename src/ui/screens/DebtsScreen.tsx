/** Debts, and a planner comparing snowball and avalanche payoff for one monthly amount. */
import { useState } from 'react';
import { Text, View } from 'react-native';

import { addMonths, formatMonth, monthOf } from '../../domain/date';
import { formatRate } from '../../domain/debts/amortization';
import { debtBalance, planDebts } from '../../domain/debts/debts';
import { PayoffPlan, compareStrategies, minimumTotal } from '../../domain/debts/strategies';
import { Ledger } from '../../domain/model';
import { amountToInput, parseAmount } from '../../domain/money';
import { Bar, Button, Card, ErrorText, Field, Heading, Row, Screen, text } from '../components';
import type { Open } from '../Shell';
import { colors, useMoney } from '../theme';

interface Props {
  ledger: Ledger;
  today: string;
  open: Open;
  onDone: () => void;
}

export function DebtsScreen({ ledger, today, open, onDone }: Props) {
  const { currency, format } = useMoney();
  const debts = planDebts(ledger);
  const owed = debts.reduce((total, debt) => total + debt.balance, 0);
  const minimums = minimumTotal(debts);
  const [budgetText, setBudgetText] = useState(minimums > 0 ? amountToInput(minimums, currency) : '');
  const parsed = parseAmount(budgetText, currency);
  const firstMonth = addMonths(monthOf(today), 1);
  const comparison = parsed.ok && owed > 0 ? compareStrategies(debts, parsed.amount, firstMonth) : null;
  const name = (id: string) => ledger.debts.find((debt) => debt.id === id)?.name ?? '?';

  const describePlan = (title: string, plan: PayoffPlan) =>
    plan.ok ? (
      <Card key={title}>
        <Text style={text.title}>{title}</Text>
        <Text style={text.body}>
          Debt-free by {formatMonth(plan.debtFreeIn)} · interest {format(plan.totalInterest)}
        </Text>
        {plan.order.map((id, index) => {
          const outcome = plan.outcomes.find((item) => item.id === id)!;
          return (
            <Text key={id} style={text.muted}>
              {index + 1}. {name(id)}: paid off {outcome.paidOffIn === null ? 'later' : formatMonth(outcome.paidOffIn)}
            </Text>
          );
        })}
      </Card>
    ) : (
      <Card key={title}>
        <Text style={text.title}>{title}</Text>
        <Text style={text.error}>{plan.error}</Text>
      </Card>
    );

  return (
    <Screen>
      <View style={text.spread}>
        <Heading>Debts</Heading>
        <Button label="Done" quiet onPress={onDone} />
      </View>
      <Button label="Add debt" onPress={() => open({ name: 'debt' })} />
      {ledger.debts.length === 0 && (
        <Text style={text.muted}>Add cards and loans to see when they will be paid off and which to pay first.</Text>
      )}
      {ledger.debts.length > 0 && (
        <Card>
          <Text style={text.muted}>Owed in total</Text>
          <Text style={text.big}>{format(owed)}</Text>
          <Text style={text.muted}>Minimum payments {format(minimums)} a month</Text>
        </Card>
      )}
      {ledger.debts.map((debt) => {
        const balance = debtBalance(ledger, debt);
        const original = debt.loan?.principal;
        return (
          <Card key={debt.id}>
            <Row
              title={debt.name}
              detail={`${formatRate(debt.aprBps)} · minimum ${format(debt.minimum)}${debt.accountId !== undefined ? ' · follows its account' : ''}`}
              amount={balance}
              accessibilityLabel={`Edit debt ${debt.name}`}
              onPress={() => open({ name: 'debt', id: debt.id })}
            />
            {original !== undefined && (
              <>
                <Bar value={original - balance} max={original} color={colors.positive} />
                <Text style={text.muted}>
                  {format(original - balance)} of {format(original)} repaid
                </Text>
              </>
            )}
            <Button label="Schedule" quiet accessibilityLabel={`Schedule for ${debt.name}`} onPress={() => open({ name: 'loan', id: debt.id })} />
          </Card>
        );
      })}

      {owed > 0 && (
        <>
          <Heading>Payoff plan</Heading>
          <Field
            label={`Paid toward debts each month (${currency.code})`}
            value={budgetText}
            onChangeText={setBudgetText}
            keyboardType="decimal-pad"
          />
          <ErrorText>{parsed.ok ? null : parsed.error}</ErrorText>
          <Text style={text.muted}>Plans start in {formatMonth(firstMonth)}. Each debt gets its minimum; the rest goes to one target at a time.</Text>
          {comparison !== null && (
            <>
              {describePlan('Avalanche: highest rate first', comparison.avalanche)}
              {describePlan('Snowball: smallest balance first', comparison.snowball)}
              {comparison.avalancheSaves > 0 && (
                <Text style={text.body}>The avalanche saves {format(comparison.avalancheSaves)} in interest.</Text>
              )}
              {comparison.minimumsOnly.ok && comparison.avalanche.ok && (
                <Text style={text.muted}>
                  Paying only the minimums: debt-free by {formatMonth(comparison.minimumsOnly.debtFreeIn)}, interest{' '}
                  {format(comparison.minimumsOnly.totalInterest)}.
                </Text>
              )}
            </>
          )}
        </>
      )}
    </Screen>
  );
}
