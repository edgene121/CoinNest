import { useState } from 'react';
import { Text, View } from 'react-native';

import { isDayKey } from '../../domain/date';
import { effectOn } from '../../domain/import/duplicates';
import { Currency, ParseResult, parseAmount } from '../../domain/money';
import { Ledger } from '../../domain/model';
import { explainDifference, finishReconciliation, lastReconciliation, reconcileError, reconcileState, setStatus, toggleCleared } from '../../domain/reconcile';
import { isIncomeCategory } from '../../domain/transactions';
import { Amount, Button, Card, Choice, ErrorText, Field, Heading, Row, Screen, text } from '../components';
import { useMoney } from '../theme';
import { LedgerApi, newId } from '../useLedger';
import { currencyFor } from './TemplateForm';
import { describeTransaction } from './TransactionsScreen';

/** A statement balance, which may be negative for cards and loans. */
export function parseBalance(input: string, currency: Currency): ParseResult {
  const trimmed = input.trim();
  const negative = trimmed.startsWith('-');
  const parsed = parseAmount(negative ? trimmed.slice(1) : trimmed, currency);
  return parsed.ok && negative ? { ok: true, amount: -parsed.amount } : parsed;
}

interface Props {
  api: LedgerApi;
  ledger: Ledger;
  accountId?: string;
  onDone: () => void;
}

export function ReconcileScreen({ api, ledger, accountId: initialAccount, onDone }: Props) {
  const { currencyOf, formatIn } = useMoney();
  const accounts = ledger.accounts.filter((account) => !account.closed);
  const [accountId, setAccountId] = useState(initialAccount ?? accounts[0]?.id);
  const [date, setDate] = useState(api.today);
  const [balance, setBalance] = useState('');
  const [adjustTo, setAdjustTo] = useState<string | undefined>();
  const [error, setError] = useState<string | null>(null);

  if (accountId === undefined) {
    return (
      <Screen>
        <Heading>Reconcile</Heading>
        <Text style={text.muted}>Add an account first.</Text>
        <Button label="Back" quiet onPress={onDone} />
      </Screen>
    );
  }

  const currency = currencyFor(ledger, currencyOf, accountId);
  const statement = parseBalance(balance, currency);
  const ready = statement.ok && isDayKey(date.trim());
  const problem = ready && statement.ok ? reconcileError(ledger, accountId, date.trim(), statement.amount) : null;
  const state = ready && statement.ok && problem === null ? reconcileState(ledger, accountId, date.trim(), statement.amount) : null;
  const hint = state !== null && state.difference !== 0 ? explainDifference(state) : null;
  const last = lastReconciliation(ledger, accountId);
  const categories = ledger.categories
    .filter((category) => !category.hidden && !isIncomeCategory(ledger, category.id))
    .map((category) => ({ value: category.id, label: category.name }));

  function run(rule: (data: Ledger) => Ledger) {
    setError(api.change(rule));
  }

  function finish(withAdjustment: boolean) {
    if (state === null) return;
    if (withAdjustment && adjustTo === undefined) return setError('Choose a category for the adjustment.');
    const failure = api.change((data) =>
      finishReconciliation(data, accountId!, state.statementDate, state.statementBalance, {
        id: newId('rc'),
        adjustment: withAdjustment ? { id: newId('t'), categoryId: adjustTo! } : undefined,
      }),
    );
    if (failure !== null) return setError(failure);
    onDone();
  }

  return (
    <Screen>
      <View style={text.spread}>
        <Heading>Reconcile</Heading>
        <Button label="Done" quiet onPress={onDone} />
      </View>
      <Choice label="Account" options={accounts.map((account) => ({ value: account.id, label: account.name }))} value={accountId} onChange={setAccountId} />
      {last !== undefined && <Text style={text.muted}>Last reconciled up to {last.date} at {formatIn(last.balance, currency.code)}.</Text>}
      <Field label="Statement date (YYYY-MM-DD)" value={date} onChangeText={setDate} autoCapitalize="none" />
      <Field label={`Statement closing balance (${currency.code})`} value={balance} onChangeText={setBalance} keyboardType="numbers-and-punctuation" />
      {balance.trim() !== '' && !statement.ok && <ErrorText>{statement.error}</ErrorText>}
      <ErrorText>{problem}</ErrorText>
      {state !== null && (
        <>
          <Card>
            <View style={text.spread}>
              <Text style={text.body}>Cleared balance</Text>
              <Amount value={state.clearedBalance} currency={currency.code} />
            </View>
            <View style={text.spread}>
              <Text style={text.body}>Difference</Text>
              <Amount value={state.difference} currency={currency.code} colored signed />
            </View>
            <Text style={state.difference === 0 ? text.muted : text.error} accessibilityLiveRegion="polite">
              {state.difference === 0
                ? 'The cleared balance matches the statement.'
                : 'Tick the transactions that appear on the statement until the difference is zero.'}
            </Text>
            {hint !== null && hint.length > 0 && (
              <>
                <Text style={text.muted}>
                  {hint.length === 1 ? 'This one would' : `These ${hint.length} would`} make it match:{' '}
                  {hint.map((transaction) => describeTransaction(ledger, transaction).title).join(', ')}.
                </Text>
                <Button
                  label="Mark these cleared"
                  quiet
                  onPress={() => run((data) => hint.reduce((next, transaction) => setStatus(next, transaction.id, 'cleared'), data))}
                />
              </>
            )}
          </Card>

          <Card>
            <Text style={text.muted}>Not yet cleared ({state.uncleared.length})</Text>
            {state.uncleared.length === 0 && <Text style={text.muted}>Everything up to the statement date is cleared.</Text>}
            {state.uncleared.map((transaction) => {
              const { title } = describeTransaction(ledger, transaction);
              return (
                <Row
                  key={transaction.id}
                  title={`☐ ${title}`}
                  detail={transaction.date}
                  amount={effectOn(transaction, accountId)!}
                  currency={currency.code}
                  signed
                  accessibilityLabel={`${title}, ${transaction.date}. Mark cleared`}
                  onPress={() => run((data) => toggleCleared(data, transaction.id))}
                />
              );
            })}
          </Card>

          <Card>
            <Text style={text.muted}>Cleared ({state.cleared.length})</Text>
            {state.cleared.map((transaction) => {
              const { title } = describeTransaction(ledger, transaction);
              const locked = transaction.status === 'reconciled';
              return (
                <Row
                  key={transaction.id}
                  title={`${locked ? '✔' : '☑'} ${title}`}
                  detail={locked ? `${transaction.date} · reconciled` : transaction.date}
                  amount={effectOn(transaction, accountId)!}
                  currency={currency.code}
                  signed
                  accessibilityLabel={`${title}, ${transaction.date}. ${locked ? 'Reconciled' : 'Mark not cleared'}`}
                  onPress={locked ? undefined : () => run((data) => toggleCleared(data, transaction.id))}
                />
              );
            })}
          </Card>

          {state.difference === 0 ? (
            <Button label="Finish reconciling" onPress={() => finish(false)} />
          ) : (
            <Card>
              <Text style={text.muted}>
                If the difference cannot be found, record it as an adjustment of {formatIn(state.difference, currency.code, true)}.
              </Text>
              <Choice label="Adjustment category" options={categories} value={adjustTo} onChange={setAdjustTo} />
              <Button label="Finish with adjustment" quiet onPress={() => finish(true)} />
            </Card>
          )}
        </>
      )}
      <ErrorText>{error}</ErrorText>
    </Screen>
  );
}
