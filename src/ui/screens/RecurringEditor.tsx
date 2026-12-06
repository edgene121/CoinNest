import { useState } from 'react';
import { Text, View } from 'react-native';

import { dayParts } from '../../domain/date';
import { addRecurring, deleteRecurring, editRecurring } from '../../domain/ledger';
import { Frequency, Ledger } from '../../domain/model';
import { describeFrequency } from '../../domain/recurring';
import { Button, Choice, ErrorText, Field, Heading, Screen, text } from '../components';
import { useMoney } from '../theme';
import { LedgerApi, newId } from '../useLedger';
import { TemplateFields, TemplateState, initialTemplate, readTemplate } from './TemplateForm';

const FREQUENCIES = [
  { value: 'weekly', label: 'Weekly' },
  { value: 'monthly', label: 'Monthly' },
  { value: 'yearly', label: 'Yearly' },
] as const;

type Kind = Frequency['kind'];

interface Props {
  api: LedgerApi;
  ledger: Ledger;
  id?: string;
  onDone: () => void;
}

/** Whole numbers only; anything else becomes NaN so validation reports it. */
const whole = (value: string) => (/^\d+$/.test(value.trim()) ? Number(value.trim()) : NaN);

export function RecurringEditor({ api, ledger, id, onDone }: Props) {
  const { currencyOf } = useMoney();
  const existing = ledger.recurring.find((rule) => rule.id === id);
  const frequency = existing?.frequency;
  const [state, setState] = useState<TemplateState>(() => initialTemplate(ledger, currencyOf, existing?.template));
  const [kind, setKind] = useState<Kind>(frequency?.kind ?? 'monthly');
  const [every, setEvery] = useState(String(frequency !== undefined && frequency.kind !== 'yearly' ? frequency.every : 1));
  const [day, setDay] = useState(String(frequency !== undefined && frequency.kind !== 'weekly' ? frequency.day : dayParts(api.today).day));
  const [month, setMonth] = useState(String(frequency?.kind === 'yearly' ? frequency.month : dayParts(api.today).month));
  const [start, setStart] = useState(existing?.start ?? api.today);
  const [end, setEnd] = useState(existing?.end ?? '');
  const [error, setError] = useState<string | null>(null);

  const built: Frequency =
    kind === 'weekly'
      ? { kind, every: whole(every) }
      : kind === 'monthly'
        ? { kind, every: whole(every), day: whole(day) }
        : { kind, month: whole(month), day: whole(day) };

  function save() {
    const read = readTemplate(state, ledger, currencyOf);
    if (!read.ok) return setError(read.error);
    const draft = { template: read.template, frequency: built, start: start.trim(), end: end.trim() === '' ? undefined : end.trim() };
    const failure = api.change((data) =>
      existing === undefined ? addRecurring(data, draft, newId('r')) : editRecurring(data, existing.id, draft),
    );
    if (failure !== null) return setError(failure);
    onDone();
  }

  const preview = Object.values(built).some((value) => Number.isNaN(value)) ? '' : describeFrequency(built);

  return (
    <Screen>
      <Heading>{existing === undefined ? 'New recurring transaction' : 'Edit recurring transaction'}</Heading>
      <TemplateFields ledger={ledger} state={state} onChange={setState} />
      <Choice label="Repeats" options={FREQUENCIES} value={kind} onChange={setKind} />
      {kind !== 'yearly' && (
        <Field label={kind === 'weekly' ? 'Every how many weeks' : 'Every how many months'} value={every} onChangeText={setEvery} keyboardType="number-pad" />
      )}
      {kind === 'yearly' && <Field label="Month (1–12)" value={month} onChangeText={setMonth} keyboardType="number-pad" />}
      {kind !== 'weekly' && <Field label="Day of month (1–31)" value={day} onChangeText={setDay} keyboardType="number-pad" />}
      {kind === 'weekly' && <Text style={text.muted}>Repeats on the start date’s weekday.</Text>}
      {kind !== 'weekly' && <Text style={text.muted}>Days past the end of a short month fall on its last day.</Text>}
      <Field label="Starts (YYYY-MM-DD)" value={start} onChangeText={setStart} autoCapitalize="none" />
      <Field label="Ends (YYYY-MM-DD, optional)" value={end} onChangeText={setEnd} autoCapitalize="none" />
      {preview !== '' && <Text style={text.body}>{preview}</Text>}
      <Text style={text.muted}>Transactions are created when they come due, including any missed while the app was closed.</Text>
      <ErrorText>{error}</ErrorText>
      <View style={text.wrap}>
        <Button label="Save recurring" onPress={save} />
        <Button label="Cancel" quiet onPress={onDone} />
        {existing !== undefined && (
          <Button
            label="Delete recurring"
            danger
            onPress={() => {
              api.change((data) => deleteRecurring(data, existing.id));
              onDone();
            }}
          />
        )}
      </View>
    </Screen>
  );
}
