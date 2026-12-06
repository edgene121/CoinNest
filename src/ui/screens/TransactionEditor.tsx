import { useState } from 'react';
import { Alert, Text, View } from 'react-native';

import { attach, attachmentError, detach, formatSize, mimeTypeFor } from '../../domain/attachments';
import { addTransaction, deleteTransaction, editTransaction } from '../../domain/ledger';
import { Attachment, Ledger } from '../../domain/model';
import { setStatus } from '../../domain/reconcile';
import { Button, Card, Choice, ErrorText, Field, Heading, Row, Screen, text } from '../components';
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

const STATUS_OPTIONS = [
  { value: 'uncleared', label: 'Not on a statement yet' },
  { value: 'cleared', label: 'Cleared' },
] as const;

export function TransactionEditor({ api, ledger, id, preset, onDone }: Props) {
  const { currencyOf } = useMoney();
  const existing = ledger.transactions.find((transaction) => transaction.id === id);
  const [state, setState] = useState<TemplateState>(() => initialTemplate(ledger, currencyOf, existing, preset));
  const [date, setDate] = useState(existing?.date ?? api.today);
  const [cleared, setCleared] = useState<'uncleared' | 'cleared'>(existing?.status === undefined ? 'uncleared' : 'cleared');
  const [attachments, setAttachments] = useState<Attachment[]>(existing?.attachments ?? []);
  const [error, setError] = useState<string | null>(null);
  const reconciled = existing?.status === 'reconciled';

  function save() {
    const read = readTemplate(state, ledger, currencyOf);
    if (!read.ok) return setError(read.error);
    const draft = { ...read.template, date: date.trim() };
    const transactionId = existing?.id ?? newId('t');
    const before = existing?.attachments ?? [];
    const failure = api.change((data) => {
      let next = existing === undefined ? addTransaction(data, draft, transactionId) : editTransaction(data, transactionId, draft);
      for (const old of before) if (!attachments.some((item) => item.id === old.id)) next = detach(next, transactionId, old.id);
      for (const item of attachments) {
        if (!before.some((old) => old.id === item.id)) next = attach(next, transactionId, item, item.id, item.addedOn);
      }
      // Reconciled transactions keep their status unless the edit changed them (editTransaction handles that).
      if (!reconciled) next = setStatus(next, transactionId, cleared === 'cleared' ? 'cleared' : undefined);
      return next;
    });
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
      {reconciled ? (
        <Text style={text.muted}>Reconciled with a statement. Changing the amount, date or account marks it cleared again.</Text>
      ) : (
        <Choice label="Statement" options={STATUS_OPTIONS} value={cleared} onChange={setCleared} />
      )}
      <Attachments items={attachments} today={api.today} onChange={setAttachments} />
      <ErrorText>{error}</ErrorText>
      <View style={text.wrap}>
        <Button label="Save transaction" onPress={save} />
        <Button label="Cancel" quiet onPress={onDone} />
        {existing !== undefined && <Button label="Delete" danger onPress={remove} />}
      </View>
    </Screen>
  );
}

/** Receipts and invoices: CoinNest keeps their name and where they are, not the file. */
function Attachments(props: { items: Attachment[]; today: string; onChange: (items: Attachment[]) => void }) {
  const [name, setName] = useState('');
  const [link, setLink] = useState('');
  const [error, setError] = useState<string | null>(null);

  function add() {
    const item: Attachment = { id: newId('a'), name: name.trim(), mimeType: mimeTypeFor(name), addedOn: props.today };
    if (link.trim() !== '') item.uri = link.trim();
    const problem = attachmentError(item);
    if (problem !== null) return setError(problem);
    props.onChange([...props.items, item]);
    setName('');
    setLink('');
    setError(null);
  }

  return (
    <Card>
      <Text style={text.muted}>Receipts and documents</Text>
      {props.items.length === 0 && <Text style={text.muted}>None. Note where a receipt is kept, such as a photo or a link.</Text>}
      {props.items.map((item) => (
        <View key={item.id} style={text.spread}>
          <View style={text.fill}>
            <Row
              title={item.name}
              detail={[item.size !== undefined ? formatSize(item.size) : '', item.uri ?? 'no link', `added ${item.addedOn}`].filter((part) => part !== '').join(' · ')}
            />
          </View>
          <Button
            label="Remove"
            quiet
            accessibilityLabel={`Remove ${item.name}`}
            onPress={() => props.onChange(props.items.filter((other) => other.id !== item.id))}
          />
        </View>
      ))}
      <Field label="Attachment name" value={name} onChangeText={setName} placeholder="receipt.jpg" autoCapitalize="none" />
      <Field label="Link (optional)" value={link} onChangeText={setLink} placeholder="https://… or content://…" autoCapitalize="none" />
      <ErrorText>{error}</ErrorText>
      <Button label="Add attachment" quiet onPress={add} />
    </Card>
  );
}
