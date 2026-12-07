import { Text, View } from 'react-native';

import { convertedBalances } from '../../domain/currency/convert';
import { ACCOUNT_KINDS, Ledger } from '../../domain/model';
import { TransactionFilter } from '../../domain/transactions';
import { Amount, Button, Card, Heading, Row, Screen, text } from '../components';
import type { Open } from '../Shell';
import { useMoney } from '../theme';
import { missingRates } from './RatesScreen';

interface Props {
  ledger: Ledger;
  today: string;
  open: Open;
  showActivity: (filter: TransactionFilter) => void;
}

export function AccountsScreen({ ledger, today, open, showActivity }: Props) {
  const { format, formatIn } = useMoney();
  const worth = convertedBalances(ledger, today);
  const missing = missingRates(ledger, today);
  const foreign = ledger.accounts.some((account) => account.currency !== undefined);
  const openAccounts = ledger.accounts.filter((account) => !account.closed);
  const closed = ledger.accounts.filter((account) => account.closed);

  return (
    <Screen>
      <View style={text.spread}>
        <Heading>Accounts</Heading>
        <Button label="Add account" onPress={() => open({ name: 'account' })} />
      </View>
      <View style={text.wrap}>
        <Button label="Debts and payoff plan" quiet onPress={() => open({ name: 'debts' })} />
        <Button label="Investments" quiet onPress={() => open({ name: 'investments' })} />
        <Button label="Shared costs" quiet onPress={() => open({ name: 'shared' })} />
        {openAccounts.length > 0 && <Button label="Reconcile" quiet onPress={() => open({ name: 'reconcile' })} />}
        {foreign && <Button label="Exchange rates" quiet onPress={() => open({ name: 'rates' })} />}
      </View>
      <Card>
        <Text style={text.muted}>Net worth</Text>
        <Amount value={worth.total} colored />
        {missing.length > 0 && (
          <Text style={text.error}>
            Leaves out balances in {missing.map((item) => item.currency).join(', ')}: no exchange rate yet.
          </Text>
        )}
      </Card>
      {ledger.accounts.length === 0 && (
        <Card>
          <Text style={text.body}>Add the accounts your money is in: cash, a bank account, a card, savings or a loan.</Text>
        </Card>
      )}
      {ACCOUNT_KINDS.map(({ kind, label }) => {
        const accounts = openAccounts.filter((account) => account.kind === kind);
        if (accounts.length === 0) return null;
        return (
          <Card key={kind}>
            <Text style={text.muted}>{label}</Text>
            {accounts.map((account) => {
              const balance = worth.accounts.get(account.id)!;
              const native = formatIn(balance.native, balance.currency);
              const converted =
                account.currency === undefined ? undefined : balance.converted === null ? 'no rate' : `≈ ${format(balance.converted)}`;
              return (
                <View key={account.id} style={text.spread}>
                  <View style={text.fill}>
                    <Row
                      title={account.name}
                      detail={converted}
                      amount={balance.native}
                      currency={balance.currency}
                      colored
                      accessibilityLabel={`${account.name}, ${native}. Show transactions`}
                      onPress={() => showActivity({ accountId: account.id })}
                    />
                  </View>
                  <Button label="Edit" quiet accessibilityLabel={`Edit ${account.name}`} onPress={() => open({ name: 'account', id: account.id })} />
                </View>
              );
            })}
          </Card>
        );
      })}
      {closed.length > 0 && (
        <Card>
          <Text style={text.muted}>Closed</Text>
          {closed.map((account) => (
            <Row key={account.id} title={account.name} detail="Closed" onPress={() => open({ name: 'account', id: account.id })} />
          ))}
        </Card>
      )}
    </Screen>
  );
}
