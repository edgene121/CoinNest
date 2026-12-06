import { useState } from 'react';
import { View } from 'react-native';

import { expenseCategories } from '../../domain/budget';
import { addGoal, deleteGoal, editGoal } from '../../domain/ledger';
import { Ledger } from '../../domain/model';
import { amountToInput, parseAmount } from '../../domain/money';
import { Button, Choice, ErrorText, Field, Heading, Screen, text } from '../components';
import { useMoney } from '../theme';
import { LedgerApi, newId } from '../useLedger';

interface Props {
  api: LedgerApi;
  ledger: Ledger;
  id?: string;
  onDone: () => void;
}

export function GoalEditor({ api, ledger, id, onDone }: Props) {
  const { currency } = useMoney();
  const existing = ledger.goals.find((goal) => goal.id === id);
  const [name, setName] = useState(existing?.name ?? '');
  const [target, setTarget] = useState(existing === undefined ? '' : amountToInput(existing.target, currency));
  const [month, setMonth] = useState(existing?.targetMonth ?? '');
  const [categoryId, setCategoryId] = useState<string | undefined>(existing?.categoryId);
  const [error, setError] = useState<string | null>(null);
  const categories = expenseCategories(ledger)
    .filter((category) => !category.hidden || category.id === categoryId)
    .map((category) => ({ value: category.id, label: category.name }));

  function save() {
    const amount = parseAmount(target, currency);
    if (!amount.ok) return setError(amount.error);
    if (categoryId === undefined) return setError('Choose the spending category that holds the savings.');
    const draft = { name, target: amount.amount, categoryId, targetMonth: month.trim() === '' ? undefined : month.trim() };
    const failure = api.change((data) =>
      existing === undefined ? addGoal(data, draft, newId('g')) : editGoal(data, existing.id, draft),
    );
    if (failure !== null) return setError(failure);
    onDone();
  }

  return (
    <Screen>
      <Heading>{existing === undefined ? 'New savings goal' : 'Edit savings goal'}</Heading>
      <Field label="Goal name" value={name} onChangeText={setName} />
      <Field label={`Target (${currency.code})`} value={target} onChangeText={setTarget} keyboardType="decimal-pad" />
      <Field label="Reach it by (YYYY-MM, optional)" value={month} onChangeText={setMonth} autoCapitalize="none" />
      <Choice label="Saved in envelope" options={categories} value={categoryId} onChange={setCategoryId} />
      <ErrorText>{error}</ErrorText>
      <View style={text.wrap}>
        <Button label="Save goal" onPress={save} />
        <Button label="Cancel" quiet onPress={onDone} />
        {existing !== undefined && (
          <Button
            label="Delete goal"
            danger
            onPress={() => {
              api.change((data) => deleteGoal(data, existing.id));
              onDone();
            }}
          />
        )}
      </View>
    </Screen>
  );
}
