import { useState } from 'react';
import { Text, View } from 'react-native';

import { computeBudget, coverOverspending, repeatLastMonth, setAssignment } from '../../domain/budget';
import { baseView } from '../../domain/currency/convert';
import { envelopesAtRisk } from '../../domain/daily';
import { MonthKey, firstDayOf, lastDayOf } from '../../domain/date';
import { goalShortfalls } from '../../domain/goals';
import { amountToInput, parseAmount } from '../../domain/money';
import { Ledger } from '../../domain/model';
import { describeTarget, targetStatuses, underfunded } from '../../domain/targets';
import { TransactionFilter } from '../../domain/transactions';
import { Amount, Button, Card, ErrorText, Field, Heading, MonthSwitcher, Row, Screen, text } from '../components';
import type { Open } from '../Shell';
import { amountColor, useMoney } from '../theme';
import { LedgerApi } from '../useLedger';

interface Props {
  api: LedgerApi;
  ledger: Ledger;
  month: MonthKey;
  onMonth: (month: MonthKey) => void;
  open: Open;
  showActivity: (filter: TransactionFilter) => void;
}

export function BudgetScreen({ api, ledger, month, onMonth, open, showActivity }: Props) {
  const { currency, format } = useMoney();
  const budget = computeBudget(ledger, month);
  const [editing, setEditing] = useState<string | null>(null);
  const [input, setInput] = useState('');
  const [error, setError] = useState<string | null>(null);
  const shortfalls = goalShortfalls(ledger, budget);
  const overspent = budget.envelopes.some((envelope) => envelope.available < 0);
  const unconverted = baseView(ledger).missing;
  const targets = new Map(targetStatuses(ledger, budget).map((status) => [status.target.categoryId, status]));
  const missing = underfunded(ledger, budget);
  const atRisk = envelopesAtRisk(ledger, month, api.today);

  function startEditing(categoryId: string, assigned: number) {
    setEditing(categoryId);
    setInput(assigned === 0 ? '' : amountToInput(assigned, currency));
    setError(null);
  }

  function saveAssignment(categoryId: string) {
    const parsed = input.trim() === '' ? { ok: true as const, amount: 0 } : parseAmount(input, currency);
    if (!parsed.ok) return setError(parsed.error);
    const failure = api.change((data) => setAssignment(data, month, categoryId, parsed.amount));
    if (failure !== null) return setError(failure);
    setEditing(null);
  }

  const fundGoals = () =>
    api.change((data) =>
      shortfalls.reduce((result, { categoryId, amount }) => {
        const assigned = result.assignments[month]?.[categoryId] ?? 0;
        return setAssignment(result, month, categoryId, assigned + amount);
      }, data),
    );

  return (
    <Screen>
      <MonthSwitcher month={month} onChange={onMonth} />
      <Card>
        <Text style={text.muted}>To be assigned</Text>
        <Text style={[text.big, { color: amountColor(budget.toBeAssigned) }]} accessibilityLabel={`To be assigned ${format(budget.toBeAssigned)}`}>
          {format(budget.toBeAssigned)}
        </Text>
        <Text style={text.muted}>
          Income this month {format(budget.income)} · assigned {format(budget.totals.assigned)}
          {budget.assignedLater !== 0 ? ` · assigned to later months ${format(budget.assignedLater)}` : ''}
          {budget.overspentLastMonth !== 0 ? ` · overspent last month ${format(budget.overspentLastMonth)}` : ''}
        </Text>
        {unconverted.length > 0 && (
          <View style={text.spread}>
            <Text style={[text.error, text.fill]}>
              {unconverted.reduce((total, item) => total + item.count, 0)} amounts in {unconverted.map((item) => item.currency).join(', ')} are left
              out until there is an exchange rate.
            </Text>
            <Button label="Add rate" quiet onPress={() => open({ name: 'rates' })} />
          </View>
        )}
        {budget.toBeAssigned < 0 && (
          <Text style={text.error}>More is assigned than you have. Take money back from an envelope.</Text>
        )}
        <View style={text.wrap}>
          <Button label="Add transaction" onPress={() => open({ name: 'transaction' })} />
          <Button label="Repeat last month" quiet onPress={() => api.change((data) => repeatLastMonth(data, month))} />
          {overspent && <Button label="Cover overspending" quiet onPress={() => api.change((data) => coverOverspending(data, month))} />}
          {shortfalls.length > 0 && <Button label="Fund goals" quiet onPress={fundGoals} />}
          <Button label="Quick assign" quiet onPress={() => open({ name: 'quick-assign' })} />
        </View>
        {missing.count > 0 && (
          <Text style={text.muted}>
            {missing.count} target{missing.count === 1 ? '' : 's'} need {format(missing.needed)} more this month.
          </Text>
        )}
        {atRisk.length > 0 && (
          <View style={text.spread}>
            <Text style={[text.muted, text.fill]}>
              {atRisk.length} envelope{atRisk.length === 1 ? ' is' : 's are'} on pace to run out this month.
            </Text>
            <Button label="Daily spending" quiet onPress={() => open({ name: 'daily' })} />
          </View>
        )}
      </Card>

      {ledger.groups
        .filter((group) => group.kind === 'expense')
        .map((group) => {
          const rows = budget.envelopes.filter((envelope) => {
            const category = ledger.categories.find((item) => item.id === envelope.categoryId)!;
            const quiet = envelope.assigned === 0 && envelope.activity === 0 && envelope.available === 0;
            return category.groupId === group.id && !(category.hidden && quiet);
          });
          if (rows.length === 0) return null;
          return (
            <Card key={group.id}>
              <Heading>{group.name}</Heading>
              {rows.map((envelope) => {
                const name = ledger.categories.find((item) => item.id === envelope.categoryId)!.name;
                const target = targets.get(envelope.categoryId);
                const targetLine =
                  target === undefined ? '' : target.funded ? ' · target funded' : ` · target needs ${format(target.needed)}`;
                return (
                  <View key={envelope.categoryId}>
                    <Row
                      title={name}
                      detail={`Assigned ${format(envelope.assigned)} · activity ${format(envelope.activity)}${targetLine}`}
                      amount={envelope.available}
                      colored
                      accessibilityLabel={`${name}, ${format(envelope.available)} available. Change assigned amount`}
                      onPress={() => startEditing(envelope.categoryId, envelope.assigned)}
                    />
                    {editing === envelope.categoryId && (
                      <View style={{ gap: 8 }}>
                        <Field
                          label={`Assign to ${name}`}
                          value={input}
                          onChangeText={setInput}
                          keyboardType="decimal-pad"
                          placeholder="0"
                          autoFocus
                        />
                        <ErrorText>{error}</ErrorText>
                        {target !== undefined && <Text style={text.muted}>Target: {describeTarget(target.target, format)}</Text>}
                        <View style={text.wrap}>
                          <Button label="Save" onPress={() => saveAssignment(envelope.categoryId)} />
                          <Button label="Cancel" quiet onPress={() => setEditing(null)} />
                          <Button label="Trend" quiet onPress={() => open({ name: 'trend', categoryId: envelope.categoryId })} />
                          <Button
                            label={target === undefined ? 'Set target' : 'Change target'}
                            quiet
                            onPress={() => open({ name: 'target', categoryId: envelope.categoryId })}
                          />
                          <Button
                            label="Show activity"
                            quiet
                            onPress={() =>
                              showActivity({ categoryId: envelope.categoryId, from: firstDayOf(month), to: lastDayOf(month) })
                            }
                          />
                        </View>
                      </View>
                    )}
                  </View>
                );
              })}
            </Card>
          );
        })}
      <Card>
        <View style={text.spread}>
          <Text style={text.body}>Available in all envelopes</Text>
          <Amount value={budget.totals.available} colored />
        </View>
      </Card>
    </Screen>
  );
}
