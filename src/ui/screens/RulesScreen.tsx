/** Categorization rules used when importing statements. Earlier rules win. */
import { useState } from 'react';
import { Text, View } from 'react-native';

import { RuleDraft, addRule, deleteRule, editRule, moveRule } from '../../domain/import/rules';
import { CategoryRule, Ledger } from '../../domain/model';
import { amountToInput, parseAmount } from '../../domain/money';
import { Button, Card, Choice, ErrorText, Field, Heading, Row, Screen, text } from '../components';
import { useMoney } from '../theme';
import { LedgerApi, newId } from '../useLedger';

const ANY = 'any';

const KIND_OPTIONS = [
  { value: ANY, label: 'Any' },
  { value: 'expense', label: 'Spending' },
  { value: 'income', label: 'Income' },
] as const;

interface Props {
  api: LedgerApi;
  ledger: Ledger;
  onDone: () => void;
}

export function RulesScreen({ api, ledger, onDone }: Props) {
  const { format } = useMoney();
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  const describe = (rule: CategoryRule) => {
    const parts = [
      rule.payeeContains !== '' ? `payee contains “${rule.payeeContains}”` : 'any payee',
      rule.kind === 'expense' ? 'spending' : rule.kind === 'income' ? 'income' : '',
      rule.minAmount !== undefined ? `from ${format(rule.minAmount)}` : '',
      rule.maxAmount !== undefined ? `up to ${format(rule.maxAmount)}` : '',
      rule.accountId !== undefined ? `on ${ledger.accounts.find((a) => a.id === rule.accountId)?.name ?? '?'}` : '',
      rule.renameTo !== undefined ? `renamed “${rule.renameTo}”` : '',
    ];
    return parts.filter((part) => part !== '').join(' · ');
  };

  return (
    <Screen>
      <View style={text.spread}>
        <Heading>Categorization rules</Heading>
        <Button label="Done" quiet onPress={onDone} />
      </View>
      <Text style={text.muted}>
        Imported transactions get the category of the first rule they match. Without a match, the category used
        most often for the same payee is suggested.
      </Text>
      {editing === 'new' ? (
        <RuleForm api={api} ledger={ledger} onClose={() => setEditing(null)} />
      ) : (
        <Button label="Add rule" onPress={() => setEditing('new')} />
      )}
      {ledger.rules.map((rule, index) =>
        editing === rule.id ? (
          <RuleForm key={rule.id} api={api} ledger={ledger} rule={rule} onClose={() => setEditing(null)} />
        ) : (
          <Card key={rule.id}>
            <Row
              title={`${index + 1}. ${ledger.categories.find((c) => c.id === rule.categoryId)?.name ?? '?'}`}
              detail={describe(rule)}
              accessibilityLabel={`Edit rule ${index + 1}`}
              onPress={() => setEditing(rule.id)}
            />
            <View style={text.wrap}>
              <Button label="↑" quiet accessibilityLabel={`Move rule ${index + 1} up`} disabled={index === 0} onPress={() => api.change((data) => moveRule(data, rule.id, -1))} />
              <Button
                label="↓"
                quiet
                accessibilityLabel={`Move rule ${index + 1} down`}
                disabled={index === ledger.rules.length - 1}
                onPress={() => api.change((data) => moveRule(data, rule.id, 1))}
              />
            </View>
          </Card>
        ),
      )}
    </Screen>
  );
}

function RuleForm({ api, ledger, rule, onClose }: { api: LedgerApi; ledger: Ledger; rule?: CategoryRule; onClose: () => void }) {
  const { currency } = useMoney();
  const [payee, setPayee] = useState(rule?.payeeContains ?? '');
  const [kind, setKind] = useState<string>(rule?.kind ?? ANY);
  const [min, setMin] = useState(rule?.minAmount === undefined ? '' : amountToInput(rule.minAmount, currency));
  const [max, setMax] = useState(rule?.maxAmount === undefined ? '' : amountToInput(rule.maxAmount, currency));
  const [accountId, setAccountId] = useState(rule?.accountId ?? ANY);
  const [categoryId, setCategoryId] = useState<string | undefined>(rule?.categoryId);
  const [rename, setRename] = useState(rule?.renameTo ?? '');
  const [error, setError] = useState<string | null>(null);

  const categories = ledger.groups
    .filter((group) => kind === 'income' || group.kind === 'expense')
    .flatMap((group) => ledger.categories.filter((category) => category.groupId === group.id && !category.hidden))
    .map((category) => ({ value: category.id, label: category.name }));

  function save() {
    const bound = (value: string) => {
      if (value.trim() === '') return { ok: true as const, amount: undefined };
      return parseAmount(value, currency);
    };
    const low = bound(min);
    const high = bound(max);
    if (!low.ok) return setError(low.error);
    if (!high.ok) return setError(high.error);
    if (categoryId === undefined) return setError('Choose a category.');
    const draft: RuleDraft = {
      payeeContains: payee,
      categoryId,
      kind: kind === ANY ? undefined : (kind as RuleDraft['kind']),
      minAmount: low.amount,
      maxAmount: high.amount,
      accountId: accountId === ANY ? undefined : accountId,
      renameTo: rename,
    };
    const failure = api.change((data) => (rule === undefined ? addRule(data, draft, newId('rule')) : editRule(data, rule.id, draft)));
    if (failure !== null) return setError(failure);
    onClose();
  }

  return (
    <Card>
      <Field label="Payee contains" value={payee} onChangeText={setPayee} autoCapitalize="none" />
      <Choice label="Applies to" options={KIND_OPTIONS} value={kind} onChange={setKind} />
      <Field label={`Smallest amount (${currency.code}, optional)`} value={min} onChangeText={setMin} keyboardType="decimal-pad" />
      <Field label={`Largest amount (${currency.code}, optional)`} value={max} onChangeText={setMax} keyboardType="decimal-pad" />
      <Choice
        label="Account"
        options={[{ value: ANY, label: 'Any' }, ...ledger.accounts.map((a) => ({ value: a.id, label: a.name }))]}
        value={accountId}
        onChange={setAccountId}
      />
      <Choice label="Category" options={categories} value={categoryId} onChange={setCategoryId} />
      <Field label="Rename payee to (optional)" value={rename} onChangeText={setRename} />
      <ErrorText>{error}</ErrorText>
      <View style={text.wrap}>
        <Button label="Save rule" onPress={save} />
        <Button label="Cancel" quiet onPress={onClose} />
        {rule !== undefined && (
          <Button
            label="Delete rule"
            danger
            onPress={() => {
              api.change((data) => deleteRule(data, rule.id));
              onClose();
            }}
          />
        )}
      </View>
    </Card>
  );
}
