/** Sets, changes or removes the target of one envelope. */
import { useState } from 'react';
import { Text, View } from 'react-native';

import { computeBudget } from '../../domain/budget';
import { addMonths, formatMonth, isMonthKey, monthOf } from '../../domain/date';
import { EnvelopeTarget, Ledger } from '../../domain/model';
import { amountToInput, parseAmount } from '../../domain/money';
import { TARGET_KINDS, removeTarget, setTarget, targetStatus } from '../../domain/targets';
import { Button, Choice, ErrorText, Field, Heading, Screen, text } from '../components';
import { useMoney } from '../theme';
import { LedgerApi } from '../useLedger';

interface Props {
  api: LedgerApi;
  ledger: Ledger;
  categoryId: string;
  onDone: () => void;
}

const EVERY = [
  { value: '1', label: 'Monthly' },
  { value: '3', label: 'Quarterly' },
  { value: '6', label: 'Twice a year' },
  { value: '12', label: 'Yearly' },
];

export function TargetEditor({ api, ledger, categoryId, onDone }: Props) {
  const { currency, format } = useMoney();
  const category = ledger.categories.find((item) => item.id === categoryId);
  const existing = ledger.targets.find((target) => target.categoryId === categoryId);
  const [kind, setKind] = useState<EnvelopeTarget['kind']>(existing?.kind ?? 'monthly');
  const [amount, setAmount] = useState(existing === undefined ? '' : amountToInput(existing.amount, currency));
  const [every, setEvery] = useState(existing?.kind === 'periodic' ? String(existing.everyMonths) : '12');
  const [due, setDue] = useState(existing?.kind === 'periodic' ? existing.dueMonth : addMonths(monthOf(api.today), 6));
  const [error, setError] = useState<string | null>(null);

  if (category === undefined) return null;

  const parsed = parseAmount(amount, currency);
  const draft: EnvelopeTarget | null = !parsed.ok
    ? null
    : kind === 'periodic'
      ? { categoryId, kind, amount: parsed.amount, everyMonths: Number(every), dueMonth: due.trim() }
      : { categoryId, kind, amount: parsed.amount };
  // A preview of this month, so the effect of the numbers is visible before saving.
  const month = monthOf(api.today);
  const envelope = computeBudget(ledger, month).envelopes.find((item) => item.categoryId === categoryId);
  const preview =
    draft !== null && envelope !== undefined && draft.amount > 0 && (draft.kind !== 'periodic' || isMonthKey(draft.dueMonth))
      ? targetStatus(draft, envelope, month)
      : null;

  function save() {
    if (!parsed.ok) return setError(parsed.error);
    const failure = api.change((data) => setTarget(data, draft!));
    if (failure !== null) return setError(failure);
    onDone();
  }

  return (
    <Screen>
      <Heading>Target for {category.name}</Heading>
      <Choice label="Kind of target" options={TARGET_KINDS.map((item) => ({ value: item.kind, label: item.label }))} value={kind} onChange={setKind} />
      <Field label={`${kind === 'periodic' ? 'Bill amount' : 'Amount'} (${currency.code})`} value={amount} onChangeText={setAmount} keyboardType="decimal-pad" />
      {kind === 'periodic' && (
        <View style={{ gap: 12 }}>
          <Choice label="Repeats" options={EVERY} value={every} onChange={setEvery} />
          <Field label="Next due (YYYY-MM)" value={due} onChangeText={setDue} autoCapitalize="none" />
        </View>
      )}
      <Text style={text.muted}>
        {kind === 'monthly' && 'Assign this much every month, whatever was spent.'}
        {kind === 'refill' && 'Top the envelope up to this much at the start of each month; what is left over counts.'}
        {kind === 'periodic' && 'Save in equal parts until the bill is due, then start again for the next one.'}
      </Text>
      {preview !== null && (
        <Text style={text.body}>
          {formatMonth(month)}: {format(preview.wanted)} wanted
          {preview.needed > 0 ? `, ${format(preview.needed)} still to assign` : ', already funded'}
          {preview.dueMonth !== undefined ? ` (due ${formatMonth(preview.dueMonth)}, ${preview.monthsLeft} months to save)` : ''}.
        </Text>
      )}
      <ErrorText>{error}</ErrorText>
      <View style={text.wrap}>
        <Button label="Save target" onPress={save} />
        <Button label="Cancel" quiet onPress={onDone} />
        {existing !== undefined && (
          <Button
            label="Remove target"
            danger
            onPress={() => {
              api.change((data) => removeTarget(data, categoryId));
              onDone();
            }}
          />
        )}
      </View>
    </Screen>
  );
}
