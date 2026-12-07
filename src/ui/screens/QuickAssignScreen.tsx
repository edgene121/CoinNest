/** Fills envelopes in one go from targets or recent spending, with a preview first. */
import { useState } from 'react';
import { Text, View } from 'react-native';

import { computeBudget } from '../../domain/budget';
import { MonthKey, formatMonth } from '../../domain/date';
import { Ledger } from '../../domain/model';
import { QUICK_ASSIGN_STRATEGIES, QuickAssignStrategy, applyQuickAssign, planQuickAssign } from '../../domain/targets';
import { Button, Card, Choice, ErrorText, Heading, Row, Screen, text } from '../components';
import { useMoney } from '../theme';
import { LedgerApi } from '../useLedger';

interface Props {
  api: LedgerApi;
  ledger: Ledger;
  month: MonthKey;
  onDone: () => void;
}

export function QuickAssignScreen({ api, ledger, month, onDone }: Props) {
  const { format } = useMoney();
  const [strategy, setStrategy] = useState<QuickAssignStrategy>(ledger.targets.length > 0 ? 'targets' : 'last-month');
  const [limit, setLimit] = useState<'yes' | 'no'>('yes');
  const [error, setError] = useState<string | null>(null);
  const budget = computeBudget(ledger, month);
  const plan = planQuickAssign(ledger, month, strategy, limit === 'yes');
  const name = (id: string) => ledger.categories.find((category) => category.id === id)?.name ?? '?';

  function assign() {
    const failure = api.change((data) => applyQuickAssign(data, month, plan));
    if (failure !== null) return setError(failure);
    onDone();
  }

  return (
    <Screen>
      <Heading>Quick assign for {formatMonth(month)}</Heading>
      <Text style={text.muted}>To be assigned: {format(budget.toBeAssigned)}</Text>
      <Choice label="Fill envelopes by" options={QUICK_ASSIGN_STRATEGIES} value={strategy} onChange={setStrategy} />
      <Choice
        label="Only use money that is still to be assigned"
        options={[
          { value: 'yes', label: 'Yes' },
          { value: 'no', label: 'No, assign it all' },
        ]}
        value={limit}
        onChange={setLimit}
      />
      <Card>
        {plan.lines.length === 0 && (
          <Text style={text.muted}>
            {strategy === 'targets'
              ? ledger.targets.length === 0
                ? 'No envelope has a target yet. Open an envelope on the budget and set one.'
                : 'Every target is funded this month.'
              : 'Nothing was spent in that time, or every envelope already has as much assigned.'}
          </Text>
        )}
        {plan.lines.map((line) => (
          <Row
            key={line.categoryId}
            title={name(line.categoryId)}
            detail={line.amount < line.wanted ? `wants ${format(line.wanted)}` : undefined}
            amount={line.amount}
          />
        ))}
        {plan.lines.length > 0 && (
          <View style={text.spread}>
            <Text style={text.body}>Total</Text>
            <Text style={text.amount}>{format(plan.total)}</Text>
          </View>
        )}
        {plan.short && (
          <Text style={text.error}>
            {format(plan.wanted - plan.total)} more is wanted than there is to assign; envelopes lower on the budget get less.
          </Text>
        )}
      </Card>
      <ErrorText>{error}</ErrorText>
      <View style={text.wrap}>
        <Button label={`Assign ${format(plan.total)}`} disabled={plan.total === 0} onPress={assign} />
        <Button label="Cancel" quiet onPress={onDone} />
      </View>
    </Screen>
  );
}
