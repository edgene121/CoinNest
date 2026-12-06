import { useState } from 'react';
import { Text, View } from 'react-native';

import { expenseCategories } from '../../domain/budget';
import { PlannedDraft, addPlanned, deletePlanned, editPlanned, recordPlanned } from '../../domain/forecast/planned';
import { Ledger } from '../../domain/model';
import { amountToInput, parseAmount } from '../../domain/money';
import { isIncomeCategory } from '../../domain/transactions';
import { Button, Choice, ErrorText, Field, Heading, Screen, text } from '../components';
import { useMoney } from '../theme';
import { LedgerApi, newId } from '../useLedger';
import { currencyFor } from './TemplateForm';

const KINDS = [
  { value: 'expense', label: 'Spending' },
  { value: 'income', label: 'Income' },
] as const;

const NO_ENVELOPE = '';

interface Props {
  api: LedgerApi;
  ledger: Ledger;
  id?: string;
  onDone: () => void;
}

/** A one-off income or expense the forecast should expect, and recording it once it happens. */
export function PlannedEditor({ api, ledger, id, onDone }: Props) {
  const { currencyOf } = useMoney();
  const existing = ledger.planned.find((item) => item.id === id);
  const open = ledger.accounts.filter((account) => !account.closed);
  const [kind, setKind] = useState<'income' | 'expense'>(existing?.kind ?? 'expense');
  const [accountId, setAccountId] = useState(existing?.accountId ?? open[0]?.id);
  const currency = currencyFor(ledger, currencyOf, accountId);
  const [amount, setAmount] = useState(existing === undefined ? '' : amountToInput(existing.amount, currency));
  const [date, setDate] = useState(existing?.date ?? '');
  const [categoryId, setCategoryId] = useState<string>(existing?.categoryId ?? NO_ENVELOPE);
  const [note, setNote] = useState(existing?.note ?? '');
  const [recordIn, setRecordIn] = useState<string | undefined>();
  const [error, setError] = useState<string | null>(null);

  const envelopes = [
    { value: NO_ENVELOPE, label: 'None' },
    ...expenseCategories(ledger)
      .filter((category) => !category.hidden || category.id === categoryId)
      .map((category) => ({ value: category.id, label: category.name })),
  ];
  // Recording needs a category: income always asks, spending only when no envelope was chosen.
  const needsCategory = kind === 'income' || categoryId === NO_ENVELOPE;
  const recordOptions = ledger.categories
    .filter((category) => !category.hidden && isIncomeCategory(ledger, category.id) === (kind === 'income'))
    .map((category) => ({ value: category.id, label: category.name }));

  function read(): PlannedDraft | null {
    if (accountId === undefined) return (setError('Add an account first.'), null);
    const parsed = parseAmount(amount, currency);
    if (!parsed.ok) return (setError(parsed.error), null);
    const draft: PlannedDraft = { kind, amount: parsed.amount, accountId, date: date.trim(), note };
    if (kind === 'expense' && categoryId !== NO_ENVELOPE) draft.categoryId = categoryId;
    return draft;
  }

  function save() {
    const draft = read();
    if (draft === null) return;
    const failure = api.change((data) => (existing === undefined ? addPlanned(data, draft, newId('p')) : editPlanned(data, existing.id, draft)));
    if (failure !== null) return setError(failure);
    onDone();
  }

  /** Saves any edits, then turns the item into a transaction dated today. */
  function record() {
    const draft = read();
    if (draft === null || existing === undefined) return;
    if (needsCategory && recordIn === undefined) return setError('Choose the category to record it in.');
    const failure = api.change((data, now) =>
      recordPlanned(editPlanned(data, existing.id, draft), existing.id, newId('t'), now, needsCategory ? recordIn : undefined),
    );
    if (failure !== null) return setError(failure);
    onDone();
  }

  return (
    <Screen>
      <Heading>{existing === undefined ? 'Plan an item' : 'Planned item'}</Heading>
      <Text style={text.muted}>Planned items only change the forecast. Record one when it happens to add the transaction.</Text>
      <Choice label="Kind" options={KINDS} value={kind} onChange={setKind} />
      <Field label="What is it" value={note} onChangeText={setNote} placeholder="Car repair" />
      <Field label={`Amount (${currency.code})`} value={amount} onChangeText={setAmount} keyboardType="decimal-pad" />
      <Field label="Expected on (YYYY-MM-DD)" value={date} onChangeText={setDate} autoCapitalize="none" />
      <Choice
        label="Account"
        options={open.map((account) => ({ value: account.id, label: account.name }))}
        value={accountId}
        onChange={setAccountId}
      />
      {kind === 'expense' && <Choice label="Comes out of envelope" options={envelopes} value={categoryId} onChange={setCategoryId} />}
      {existing !== undefined && needsCategory && <Choice label="When recorded, file under" options={recordOptions} value={recordIn} onChange={setRecordIn} />}
      <ErrorText>{error}</ErrorText>
      <View style={text.wrap}>
        <Button label="Save planned item" onPress={save} />
        <Button label="Cancel" quiet onPress={onDone} />
        {existing !== undefined && <Button label="Record now" quiet onPress={record} />}
        {existing !== undefined && (
          <Button
            label="Delete"
            danger
            onPress={() => {
              api.change((data) => deletePlanned(data, existing.id));
              onDone();
            }}
          />
        )}
      </View>
    </Screen>
  );
}
