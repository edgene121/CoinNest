import { useState } from 'react';
import { Text, View } from 'react-native';

import { addMonths, monthOf } from '../../domain/date';
import { formatRate, levelPayment, parseRate } from '../../domain/debts/amortization';
import { DebtDraft, addDebt, deleteDebt, editDebt } from '../../domain/debts/debts';
import { Ledger } from '../../domain/model';
import { amountToInput, parseAmount } from '../../domain/money';
import { Button, Choice, ErrorText, Field, Heading, Screen, text } from '../components';
import { useMoney } from '../theme';
import { LedgerApi, newId } from '../useLedger';

const MANUAL = 'manual';

interface Props {
  api: LedgerApi;
  ledger: Ledger;
  id?: string;
  onDone: () => void;
}

export function DebtEditor({ api, ledger, id, onDone }: Props) {
  const { currency, format } = useMoney();
  const existing = ledger.debts.find((debt) => debt.id === id);
  const linkable = ledger.accounts.filter((account) => account.kind === 'card' || account.kind === 'loan');
  const [name, setName] = useState(existing?.name ?? '');
  const [rate, setRate] = useState(existing === undefined ? '' : formatRate(existing.aprBps).replace('%', ''));
  const [minimum, setMinimum] = useState(existing === undefined ? '' : amountToInput(existing.minimum, currency));
  const [source, setSource] = useState(existing?.accountId ?? (existing === undefined ? (linkable[0]?.id ?? MANUAL) : MANUAL));
  const [balance, setBalance] = useState(existing?.balance === undefined ? '' : amountToInput(existing.balance, currency));
  const [isLoan, setIsLoan] = useState(existing?.loan !== undefined ? 'yes' : 'no');
  const [principal, setPrincipal] = useState(existing?.loan === undefined ? '' : amountToInput(existing.loan.principal, currency));
  const [term, setTerm] = useState(existing?.loan === undefined ? '' : String(existing.loan.termMonths));
  const [firstPayment, setFirstPayment] = useState(existing?.loan?.firstPayment ?? addMonths(monthOf(api.today), 1));
  const [error, setError] = useState<string | null>(null);

  const termMonths = /^\d+$/.test(term.trim()) ? Number(term.trim()) : NaN;
  const aprBps = parseRate(rate);
  const principalAmount = parseAmount(principal, currency);
  const suggested =
    isLoan === 'yes' && aprBps !== null && principalAmount.ok && principalAmount.amount > 0 && termMonths >= 1 && termMonths <= 600
      ? levelPayment(principalAmount.amount, aprBps, termMonths)
      : null;

  function save() {
    if (aprBps === null) return setError('Enter the interest rate as a percentage, such as 5.49.');
    const minimumAmount = parseAmount(minimum, currency);
    if (!minimumAmount.ok) return setError(`Minimum payment: ${minimumAmount.error}`);
    const draft: DebtDraft = { name, aprBps, minimum: minimumAmount.amount };
    if (source === MANUAL) {
      const owed = parseAmount(balance, currency);
      if (!owed.ok) return setError(`Amount owed: ${owed.error}`);
      draft.balance = owed.amount;
    } else {
      draft.accountId = source;
    }
    if (isLoan === 'yes') {
      if (!principalAmount.ok) return setError(`Amount borrowed: ${principalAmount.error}`);
      draft.loan = { principal: principalAmount.amount, termMonths, firstPayment: firstPayment.trim() };
    }
    const failure = api.change((data) => (existing === undefined ? addDebt(data, draft, newId('debt')) : editDebt(data, existing.id, draft)));
    if (failure !== null) return setError(failure);
    onDone();
  }

  return (
    <Screen>
      <Heading>{existing === undefined ? 'New debt' : 'Edit debt'}</Heading>
      <Field label="Debt name" value={name} onChangeText={setName} />
      <Field label="Interest rate (% a year)" value={rate} onChangeText={setRate} keyboardType="decimal-pad" />
      <Field label={`Minimum payment (${currency.code})`} value={minimum} onChangeText={setMinimum} keyboardType="decimal-pad" />
      <Choice
        label="Balance comes from"
        options={[...linkable.map((account) => ({ value: account.id, label: account.name })), { value: MANUAL, label: 'Entered here' }]}
        value={source}
        onChange={setSource}
      />
      {source === MANUAL ? (
        <Field label={`Amount owed (${currency.code})`} value={balance} onChangeText={setBalance} keyboardType="decimal-pad" />
      ) : (
        <Text style={text.muted}>The balance is what the account owes, so payments recorded as transfers reduce it.</Text>
      )}
      <Choice
        label="Installment loan with fixed terms"
        options={[{ value: 'no', label: 'No' }, { value: 'yes', label: 'Yes' }]}
        value={isLoan}
        onChange={setIsLoan}
      />
      {isLoan === 'yes' && (
        <View style={{ gap: 12 }}>
          <Field label={`Amount borrowed (${currency.code})`} value={principal} onChangeText={setPrincipal} keyboardType="decimal-pad" />
          <Field label="Term (months)" value={term} onChangeText={setTerm} keyboardType="number-pad" />
          <Field label="First payment (YYYY-MM)" value={firstPayment} onChangeText={setFirstPayment} autoCapitalize="none" />
          {suggested !== null && (
            <View style={text.spread}>
              <Text style={[text.body, text.fill]}>Monthly payment for these terms: {format(suggested)}</Text>
              <Button label="Use as minimum" quiet onPress={() => setMinimum(amountToInput(suggested, currency))} />
            </View>
          )}
        </View>
      )}
      <ErrorText>{error}</ErrorText>
      <View style={text.wrap}>
        <Button label="Save debt" onPress={save} />
        <Button label="Cancel" quiet onPress={onDone} />
        {existing !== undefined && (
          <Button
            label="Delete debt"
            danger
            onPress={() => {
              api.change((data) => deleteDebt(data, existing.id));
              onDone();
            }}
          />
        )}
      </View>
    </Screen>
  );
}
