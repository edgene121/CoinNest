import { useState } from 'react';
import { Alert, View } from 'react-native';

import { addTransaction, deleteTransaction, editTransaction } from '../../domain/ledger';
import { Ledger } from '../../domain/model';
import { Button, ErrorText, Field, Heading, Screen, text } from '../components';
import { useMoney } from '../theme';
import { LedgerApi, newId } from '../useLedger';
import { TemplateFields, TemplateState, initialTemplate, readTemplate } from './TemplateForm';

interface Props {
  api: LedgerApi;
  ledger: Ledger;
  id?: string;
  preset?: { accountId?: string; categoryId?: string };
  onDone: () => void;
}

export function TransactionEditor({ api, ledger, id, preset, onDone }: Props) {
  const { currencyOf } = useMoney();
  const existing = ledger.transactions.find((transaction) => transaction.id === id);
  const [state, setState] = useState<TemplateState>(() => initialTemplate(ledger, currencyOf, existing, preset));
  const [date, setDate] = useState(existing?.date ?? api.today);
  const [error, setError] = useState<string | null>(null);

  function save() {
    const read = readTemplate(state, ledger, currencyOf);
    if (!read.ok) return setError(read.error);
    const draft = { ...read.template, date: date.trim() };
    const failure = api.change((data) =>
      existing === undefined ? addTransaction(data, draft, newId('t')) : editTransaction(data, existing.id, draft),
    );
    if (failure !== null) return setError(failure);
    onDone();
  }

  function remove() {
    Alert.alert('Delete this transaction?', 'Account balances and the budget will change.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => {
          api.change((data) => deleteTransaction(data, existing!.id));
          onDone();
        },
      },
    ]);
  }

  return (
    <Screen>
      <Heading>{existing === undefined ? 'New transaction' : 'Edit transaction'}</Heading>
      <TemplateFields
        ledger={ledger}
        state={state}
        onChange={setState}
        keepAccounts={[existing?.accountId, existing?.toAccountId].filter((value): value is string => value !== undefined)}
      />
      <Field label="Date (YYYY-MM-DD)" value={date} onChangeText={setDate} autoCapitalize="none" />
      <ErrorText>{error}</ErrorText>
      <View style={text.wrap}>
        <Button label="Save transaction" onPress={save} />
        <Button label="Cancel" quiet onPress={onDone} />
        {existing !== undefined && <Button label="Delete" danger onPress={remove} />}
      </View>
    </Screen>
  );
}
