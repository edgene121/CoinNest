import { Text, View } from 'react-native';

import { ACCOUNT_KINDS, Ledger } from '../../domain/model';
import { TransactionFilter, balances } from '../../domain/transactions';
import { Amount, Button, Card, Heading, Row, Screen, text } from '../components';
import type { Open } from '../Shell';
import { useMoney } from '../theme';

interface Props {
  ledger: Ledger;
  open: Open;
  showActivity: (filter: TransactionFilter) => void;
}

export function AccountsScreen({ ledger, open, showActivity }: Props) {
  const { format } = useMoney();
  const current = balances(ledger);
  const netWorth = [...current.values()].reduce((total, balance) => total + balance, 0);
  const openAccounts = ledger.accounts.filter((account) => !account.closed);
  const closed = ledger.accounts.filter((account) => account.closed);

  return (
    <Screen>
      <View style={text.spread}>
        <Heading>Accounts</Heading>
        <Button label="Add account" onPress={() => open({ name: 'account' })} />
      </View>
      <Button label="Debts and payoff plan" quiet onPress={() => open({ name: 'debts' })} />
      <Card>
        <Text style={text.muted}>Net worth</Text>
        <Amount value={netWorth} colored />
      </Card>
      {ledger.accounts.length === 0 && (
        <Card>
          <Text style={text.body}>Add the accounts your money is in: cash, a bank account, a card or savings.</Text>
        </Card>
      )}
      {ACCOUNT_KINDS.map(({ kind, label }) => {
        const accounts = openAccounts.filter((account) => account.kind === kind);
        if (accounts.length === 0) return null;
        return (
          <Card key={kind}>
            <Text style={text.muted}>{label}</Text>
            {accounts.map((account) => (
              <View key={account.id} style={text.spread}>
                <View style={text.fill}>
                  <Row
                    title={account.name}
                    amount={current.get(account.id) ?? 0}
                    colored
                    accessibilityLabel={`${account.name}, ${format(current.get(account.id) ?? 0)}. Show transactions`}
                    onPress={() => showActivity({ accountId: account.id })}
                  />
                </View>
                <Button label="Edit" quiet accessibilityLabel={`Edit ${account.name}`} onPress={() => open({ name: 'account', id: account.id })} />
              </View>
            ))}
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
