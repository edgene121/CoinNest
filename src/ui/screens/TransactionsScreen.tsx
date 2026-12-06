import { useState } from 'react';
import { Text, View } from 'react-native';

import { accountCurrency } from '../../domain/currency/convert';
import { formatDay } from '../../domain/date';
import { Ledger, Transaction } from '../../domain/model';
import { TransactionFilter, filterTransactions } from '../../domain/transactions';
import { Button, Card, Chip, Field, Row, Screen, text } from '../components';
import type { Open } from '../Shell';
import { useMoney } from '../theme';

const PAGE = 100;

const KINDS: readonly { value: Transaction['kind'] | undefined; label: string }[] = [
  { value: undefined, label: 'All' },
  { value: 'expense', label: 'Spending' },
  { value: 'income', label: 'Income' },
  { value: 'transfer', label: 'Transfers' },
];

/** "Groceries · Checking", "Checking → Savings", with the payee first when there is one. */
export function describeTransaction(ledger: Ledger, transaction: Transaction): { title: string; detail: string } {
  const account = (id: string | undefined) => ledger.accounts.find((item) => item.id === id)?.name ?? '?';
  const category = ledger.categories.find((item) => item.id === transaction.categoryId)?.name ?? '';
  const where =
    transaction.kind === 'transfer'
      ? `${account(transaction.accountId)} → ${account(transaction.toAccountId)}`
      : `${category} · ${account(transaction.accountId)}`;
  const title = transaction.payee !== '' ? transaction.payee : transaction.kind === 'transfer' ? 'Transfer' : category;
  const extras = [where, transaction.note, transaction.recurringId !== undefined ? 'recurring' : ''].filter((part) => part !== '');
  return { title, detail: extras.join(' · ') };
}

/** The currency code an account keeps its money in. */
export function currencyCode(ledger: Ledger, accountId: string): string {
  return accountCurrency(ledger, ledger.accounts.find((account) => account.id === accountId));
}

/** Income shows as positive, spending as negative; transfers are neither. */
export function signedAmount(transaction: Transaction): number {
  return transaction.kind === 'expense' ? -transaction.amount : transaction.amount;
}

interface Props {
  ledger: Ledger;
  filter: TransactionFilter;
  onFilter: (filter: TransactionFilter) => void;
  open: Open;
}

export function TransactionsScreen({ ledger, filter, onFilter, open }: Props) {
  const { formatIn } = useMoney();
  const [shown, setShown] = useState(PAGE);
  const matches = filterTransactions(ledger, filter);
  const narrowed = [
    filter.accountId !== undefined && ledger.accounts.find((account) => account.id === filter.accountId)?.name,
    filter.categoryId !== undefined && ledger.categories.find((category) => category.id === filter.categoryId)?.name,
    filter.from !== undefined && filter.to !== undefined && `${filter.from} to ${filter.to}`,
  ].filter((part): part is string => typeof part === 'string');

  const visible = matches.slice(0, shown);
  const days = new Map<string, Transaction[]>();
  for (const transaction of visible) days.set(transaction.date, [...(days.get(transaction.date) ?? []), transaction]);

  return (
    <Screen>
      <View style={text.spread}>
        <Text style={text.title} accessibilityRole="header">
          Activity
        </Text>
        <Button label="Add" onPress={() => open({ name: 'transaction', preset: filter })} />
      </View>
      <Field label="Search payee, note or category" value={filter.text ?? ''} onChangeText={(value) => onFilter({ ...filter, text: value })} />
      <View style={text.wrap} accessibilityRole="radiogroup" accessibilityLabel="Kind">
        {KINDS.map((kind) => (
          <Chip key={kind.label} label={kind.label} selected={filter.kind === kind.value} onPress={() => onFilter({ ...filter, kind: kind.value })} />
        ))}
      </View>
      {narrowed.length > 0 && (
        <View style={text.spread}>
          <Text style={[text.muted, text.fill]}>Only {narrowed.join(' · ')}</Text>
          <Button label="Show all" quiet onPress={() => onFilter({ text: filter.text, kind: filter.kind })} />
        </View>
      )}
      <Text style={text.muted}>
        {matches.length === 0
          ? ledger.transactions.length === 0
            ? 'No transactions yet. Add an account first, then record what you spend and earn.'
            : 'Nothing matches.'
          : `${matches.length} transaction${matches.length === 1 ? '' : 's'}`}
      </Text>
      {[...days.entries()].map(([day, transactions]) => (
        <Card key={day}>
          <Text style={text.muted}>{formatDay(day)}</Text>
          {transactions.map((transaction) => {
            const { title, detail } = describeTransaction(ledger, transaction);
            return (
              <Row
                key={transaction.id}
                title={title}
                detail={detail}
                amount={signedAmount(transaction)}
                currency={currencyCode(ledger, transaction.accountId)}
                signed={transaction.kind !== 'transfer'}
                accessibilityLabel={`${title}, ${formatIn(signedAmount(transaction), currencyCode(ledger, transaction.accountId), true)}. Edit`}
                onPress={() => open({ name: 'transaction', id: transaction.id })}
              />
            );
          })}
        </Card>
      ))}
      {matches.length > shown && <Button label="Show more" quiet onPress={() => setShown(shown + PAGE)} />}
    </Screen>
  );
}
