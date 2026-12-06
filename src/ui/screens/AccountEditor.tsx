import { useState } from 'react';
import { Text, View } from 'react-native';

import {
  addAccount,
  closeAccountError,
  deleteAccount,
  deleteAccountError,
  editAccount,
  setAccountClosed,
} from '../../domain/ledger';
import { ACCOUNT_KINDS, AccountKind, Ledger } from '../../domain/model';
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

const SIGN_OPTIONS = [
  { value: 'have', label: 'Money I have' },
  { value: 'owe', label: 'Money I owe' },
] as const;

export function AccountEditor({ api, ledger, id, onDone }: Props) {
  const { currency } = useMoney();
  const existing = ledger.accounts.find((account) => account.id === id);
  const [name, setName] = useState(existing?.name ?? '');
  const [kind, setKind] = useState<AccountKind>(existing?.kind ?? 'bank');
  const [opening, setOpening] = useState(existing === undefined ? '' : amountToInput(existing.openingBalance, currency));
  const [owe, setOwe] = useState<'have' | 'owe'>((existing?.openingBalance ?? 0) < 0 ? 'owe' : 'have');
  const [openedOn, setOpenedOn] = useState(existing?.openedOn ?? api.today);
  const [error, setError] = useState<string | null>(null);

  function save() {
    const parsed = opening.trim() === '' ? { ok: true as const, amount: 0 } : parseAmount(opening, currency);
    if (!parsed.ok) return setError(parsed.error);
    const draft = { name, kind, openingBalance: owe === 'owe' ? -parsed.amount : parsed.amount, openedOn: openedOn.trim() };
    const failure = api.change((data) =>
      existing === undefined ? addAccount(data, draft, newId('a')) : editAccount(data, existing.id, draft),
    );
    if (failure !== null) return setError(failure);
    onDone();
  }

  function act(rule: (data: Ledger) => Ledger) {
    const failure = api.change(rule);
    if (failure !== null) return setError(failure);
    onDone();
  }

  const closeProblem = existing === undefined || existing.closed ? null : closeAccountError(ledger, existing.id);
  const deleteProblem = existing === undefined ? null : deleteAccountError(ledger, existing.id);

  return (
    <Screen>
      <Heading>{existing === undefined ? 'New account' : 'Edit account'}</Heading>
      <Field label="Account name" value={name} onChangeText={setName} />
      <Choice label="Type" options={ACCOUNT_KINDS.map((item) => ({ value: item.kind, label: item.label }))} value={kind} onChange={setKind} />
      <Field label={`Opening balance (${currency.code})`} value={opening} onChangeText={setOpening} keyboardType="decimal-pad" placeholder="0" />
      <Choice label="The opening balance is" options={SIGN_OPTIONS} value={owe} onChange={setOwe} />
      <Field label="Opened on (YYYY-MM-DD)" value={openedOn} onChangeText={setOpenedOn} autoCapitalize="none" />
      <Text style={text.muted}>The opening balance counts as money to assign in the month the account opened.</Text>
      <ErrorText>{error}</ErrorText>
      <View style={text.wrap}>
        <Button label="Save account" onPress={save} />
        <Button label="Cancel" quiet onPress={onDone} />
      </View>
      {existing !== undefined && (
        <View style={{ gap: 8 }}>
          {existing.closed ? (
            <Button label="Reopen account" quiet onPress={() => act((data) => setAccountClosed(data, existing.id, false))} />
          ) : (
            <Button label="Close account" quiet disabled={closeProblem !== null} onPress={() => act((data) => setAccountClosed(data, existing.id, true))} />
          )}
          {closeProblem !== null && <Text style={text.muted}>{closeProblem}</Text>}
          <Button label="Delete account" danger disabled={deleteProblem !== null} onPress={() => act((data) => deleteAccount(data, existing.id))} />
          {deleteProblem !== null && <Text style={text.muted}>{deleteProblem}</Text>}
        </View>
      )}
    </Screen>
  );
}
