/** Adds or edits a shared cost: who paid, who shares it, and how it is divided. */
import { useState } from 'react';
import { Text, View } from 'react-native';

import { formatDay, isDayKey } from '../../domain/date';
import { Ledger, Share } from '../../domain/model';
import { amountToInput, parseAmount } from '../../domain/money';
import {
  ME,
  SharedDraft,
  addShared,
  deleteShared,
  editShared,
  personName,
  splitByWeights,
  splitEqually,
  splitWithFixed,
} from '../../domain/shared';
import { Button, Chip, Choice, ErrorText, Field, Heading, Row, Screen, text } from '../components';
import { useMoney } from '../theme';
import { LedgerApi, newId } from '../useLedger';

type Method = 'equal' | 'weights' | 'exact';

const METHODS: readonly { value: Method; label: string }[] = [
  { value: 'equal', label: 'Equally' },
  { value: 'weights', label: 'By shares' },
  { value: 'exact', label: 'Exact amounts' },
];

interface Props {
  api: LedgerApi;
  ledger: Ledger;
  id?: string;
  /** For a new cost: the group to file it under. */
  group?: string;
  onDone: () => void;
}

export function SharedEntryEditor({ api, ledger, id, group: presetGroup, onDone }: Props) {
  const { currency, format } = useMoney();
  const existing = ledger.shared.find((entry) => entry.id === id);
  const active = ledger.people.filter((person) => !person.archived || existing?.shares.some((share) => share.personId === person.id) || existing?.paidBy === person.id);
  const everyone = [ME, ...active.map((person) => person.id)];
  const [description, setDescription] = useState(existing?.description ?? '');
  const [amount, setAmount] = useState(existing === undefined ? '' : amountToInput(existing.amount, currency));
  const [date, setDate] = useState(existing?.date ?? api.today);
  const [group, setGroup] = useState(existing?.group ?? presetGroup ?? '');
  const [paidBy, setPaidBy] = useState(existing?.paidBy ?? ME);
  const [chosen, setChosen] = useState<string[]>(existing?.shares.map((share) => share.personId) ?? everyone);
  const [method, setMethod] = useState<Method>(existing === undefined ? 'equal' : 'exact');
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries((existing?.shares ?? []).map((share) => [share.personId, amountToInput(share.amount, currency)])),
  );
  const [error, setError] = useState<string | null>(null);

  if (existing?.kind === 'settlement') {
    return (
      <Screen>
        <Heading>Payment back</Heading>
        <Text style={text.body}>
          {personName(ledger, existing.paidBy)} paid {personName(ledger, existing.shares[0].personId)} {format(existing.amount)} on {formatDay(existing.date)}.
        </Text>
        <View style={text.wrap}>
          <Button
            label="Delete payment"
            danger
            onPress={() => {
              api.change((data) => deleteShared(data, existing.id));
              onDone();
            }}
          />
          <Button label="Back" quiet onPress={onDone} />
        </View>
      </Screen>
    );
  }

  const total = parseAmount(amount, currency);
  const toggle = (personId: string) =>
    setChosen((current) => (current.includes(personId) ? current.filter((item) => item !== personId) : everyone.filter((item) => item === personId || current.includes(item))));

  /** The shares as entered, or an error message. */
  function shares(): Share[] | string {
    if (!total.ok) return total.error;
    if (chosen.length === 0) return 'Choose who shares the cost.';
    if (method === 'equal') return splitEqually(total.amount, chosen);
    if (method === 'weights') {
      const weights = chosen.map((personId) => ({ personId, weight: Number((values[personId] ?? '1').trim() || '0') }));
      if (weights.some((item) => !Number.isInteger(item.weight) || item.weight < 0)) return 'Shares are whole numbers, such as 1 or 2.';
      if (weights.every((item) => item.weight === 0)) return 'Give someone at least one share.';
      return splitByWeights(total.amount, weights);
    }
    const fixed: Share[] = [];
    const rest: string[] = [];
    for (const personId of chosen) {
      const typed = (values[personId] ?? '').trim();
      if (typed === '') {
        rest.push(personId);
        continue;
      }
      const parsed = parseAmount(typed, currency);
      if (!parsed.ok) return `${personName(ledger, personId)}: ${parsed.error}`;
      fixed.push({ personId, amount: parsed.amount });
    }
    const result = splitWithFixed(total.amount, fixed, rest);
    return result.ok ? result.shares : result.error;
  }

  const preview = shares();

  function save() {
    if (typeof preview === 'string') return setError(preview);
    if (!isDayKey(date.trim())) return setError('Enter the date as YYYY-MM-DD.');
    const draft: SharedDraft = {
      kind: 'expense',
      date: date.trim(),
      description,
      paidBy,
      amount: total.ok ? total.amount : 0,
      shares: preview,
      group: group.trim() === '' ? undefined : group,
    };
    const failure = api.change((data) => (existing === undefined ? addShared(data, draft, newId('sh')) : editShared(data, existing.id, draft)));
    if (failure !== null) return setError(failure);
    onDone();
  }

  return (
    <Screen>
      <Heading>{existing === undefined ? 'New shared cost' : 'Edit shared cost'}</Heading>
      <Field label="What was it for" value={description} onChangeText={setDescription} />
      <Field label={`Amount (${currency.code})`} value={amount} onChangeText={setAmount} keyboardType="decimal-pad" />
      <Field label="Date (YYYY-MM-DD)" value={date} onChangeText={setDate} autoCapitalize="none" />
      <Field label="Group (optional)" value={group} onChangeText={setGroup} placeholder="Flat, Lisbon trip…" />
      <Choice label="Paid by" options={everyone.map((personId) => ({ value: personId, label: personName(ledger, personId) }))} value={paidBy} onChange={setPaidBy} />
      <View style={{ gap: 6 }}>
        <Text style={text.muted}>Shared between</Text>
        <View style={text.wrap}>
          {everyone.map((personId) => (
            <Chip key={personId} role="checkbox" label={personName(ledger, personId)} selected={chosen.includes(personId)} onPress={() => toggle(personId)} />
          ))}
        </View>
      </View>
      <Choice label="Divide" options={METHODS} value={method} onChange={setMethod} />
      {method !== 'equal' &&
        chosen.map((personId) => (
          <Field
            key={personId}
            label={method === 'weights' ? `Shares for ${personName(ledger, personId)}` : `Amount for ${personName(ledger, personId)} (${currency.code})`}
            value={values[personId] ?? ''}
            onChangeText={(value) => setValues((current) => ({ ...current, [personId]: value }))}
            keyboardType={method === 'weights' ? 'number-pad' : 'decimal-pad'}
            placeholder={method === 'weights' ? '1' : 'rest split evenly'}
          />
        ))}
      {typeof preview !== 'string' && (
        <View>
          {preview.map((share) => (
            <Row key={share.personId} title={personName(ledger, share.personId)} amount={share.amount} />
          ))}
        </View>
      )}
      <ErrorText>{error}</ErrorText>
      <View style={text.wrap}>
        <Button label="Save cost" onPress={save} />
        <Button label="Cancel" quiet onPress={onDone} />
        {existing !== undefined && (
          <Button
            label="Delete cost"
            danger
            onPress={() => {
              api.change((data) => deleteShared(data, existing.id));
              onDone();
            }}
          />
        )}
      </View>
    </Screen>
  );
}
