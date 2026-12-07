/** People costs are shared with, who owes whom, and how to settle up. */
import { useState } from 'react';
import { Text, View } from 'react-native';

import { formatDay } from '../../domain/date';
import { Ledger } from '../../domain/model';
import {
  ME,
  Payment,
  activityWith,
  addPerson,
  deletePerson,
  deletePersonError,
  netPositions,
  pairwiseWithMe,
  personName,
  recordSettlement,
  setPersonArchived,
  settleUp,
  sharedGroups,
} from '../../domain/shared';
import { Button, Card, Chip, ErrorText, Field, Heading, Row, Screen, text } from '../components';
import type { Open } from '../Shell';
import { useMoney } from '../theme';
import { LedgerApi, newId } from '../useLedger';

interface Props {
  api: LedgerApi;
  ledger: Ledger;
  open: Open;
  onDone: () => void;
}

const ALL = '';

export function SharedScreen({ api, ledger, open, onDone }: Props) {
  const { format } = useMoney();
  const [name, setName] = useState('');
  const [group, setGroup] = useState(ALL);
  const [selected, setSelected] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const groups = sharedGroups(ledger);
  const scope = group === ALL ? undefined : group;
  const pairs = pairwiseWithMe(ledger, scope);
  const payments = settleUp(netPositions(ledger, scope));
  const entries = ledger.shared
    .filter((entry) => scope === undefined || entry.group === scope)
    .sort((a, b) => (a.date === b.date ? 0 : a.date < b.date ? 1 : -1))
    .slice(0, 30);

  const run = (rule: (data: Ledger) => Ledger) => setError(api.change(rule));

  function add() {
    const failure = api.change((data) => addPerson(data, name, newId('p')));
    if (failure !== null) return setError(failure);
    setName('');
    setError(null);
  }

  const describeBalance = (personId: string, amount: number) =>
    amount > 0 ? `${personName(ledger, personId)} owes you ${format(amount)}` : `You owe ${personName(ledger, personId)} ${format(-amount)}`;

  const describePayment = (payment: Payment) =>
    `${personName(ledger, payment.from)} ${payment.from === ME ? 'pay' : 'pays'} ${personName(ledger, payment.to)} ${format(payment.amount)}`;

  return (
    <Screen>
      <View style={text.spread}>
        <Heading>Shared costs</Heading>
        <Button label="Done" quiet onPress={onDone} />
      </View>
      <Text style={text.muted}>
        Costs split with other people. Only what you paid from an account belongs in the budget; these records keep track of who owes whom.
      </Text>
      <View style={text.wrap}>
        <Button label="Add shared cost" disabled={ledger.people.length === 0} onPress={() => open({ name: 'shared-entry', group: scope })} />
      </View>
      <View style={text.spread}>
        <View style={text.fill}>
          <Field label="New person" value={name} onChangeText={setName} placeholder="Name" />
        </View>
        <Button label="Add person" quiet onPress={add} />
      </View>
      <ErrorText>{error}</ErrorText>

      {groups.length > 0 && (
        <View style={text.wrap} accessibilityRole="radiogroup" accessibilityLabel="Group">
          <Chip label="All" selected={group === ALL} onPress={() => setGroup(ALL)} />
          {groups.map((item) => (
            <Chip key={item} label={item} selected={group === item} onPress={() => setGroup(item)} />
          ))}
        </View>
      )}

      <Card>
        <Text style={text.title}>Between you and others</Text>
        {ledger.people.length === 0 && <Text style={text.muted}>Add the people you share costs with.</Text>}
        {ledger.people
          .filter((person) => !person.archived || pairs.has(person.id))
          .map((person) => {
            const amount = pairs.get(person.id) ?? 0;
            const open_ = selected === person.id;
            return (
              <View key={person.id} style={{ gap: 6 }}>
                <Row
                  title={person.name}
                  detail={amount === 0 ? 'Settled' : describeBalance(person.id, amount)}
                  amount={amount}
                  colored
                  accessibilityLabel={`${person.name}: ${amount === 0 ? 'settled' : describeBalance(person.id, amount)}. Show history`}
                  onPress={() => setSelected(open_ ? null : person.id)}
                />
                {open_ && (
                  <View style={{ gap: 6 }}>
                    {activityWith(ledger, person.id)
                      .filter((row) => scope === undefined || row.entry.group === scope)
                      .slice(0, 10)
                      .map((row) => (
                        <Row
                          key={row.entry.id}
                          title={row.entry.kind === 'settlement' ? 'Payment back' : row.entry.description}
                          detail={formatDay(row.entry.date)}
                          amount={row.effect}
                          signed
                        />
                      ))}
                    <View style={text.wrap}>
                      {amount !== 0 && (
                        <Button
                          label="Record payment"
                          quiet
                          accessibilityLabel={`Record payment with ${person.name}`}
                          onPress={() =>
                            run((data) =>
                              amount > 0
                                ? recordSettlement(data, person.id, ME, amount, api.today, newId('sh'), scope)
                                : recordSettlement(data, ME, person.id, -amount, api.today, newId('sh'), scope),
                            )
                          }
                        />
                      )}
                      {amount === 0 && !person.archived && (
                        <Button label="Archive" quiet onPress={() => run((data) => setPersonArchived(data, person.id, true))} />
                      )}
                      {person.archived && <Button label="Restore" quiet onPress={() => run((data) => setPersonArchived(data, person.id, false))} />}
                      {deletePersonError(ledger, person.id) === null && (
                        <Button label="Delete" danger onPress={() => run((data) => deletePerson(data, person.id))} />
                      )}
                    </View>
                  </View>
                )}
              </View>
            );
          })}
      </Card>

      {payments.length > 0 && (
        <Card>
          <Text style={text.title}>{scope === undefined ? 'Settle everything' : `Settle ${scope}`}</Text>
          <Text style={text.muted}>The fewest payments that square everyone, including costs you were not part of.</Text>
          {payments.map((payment) => (
            <View key={`${payment.from}>${payment.to}`} style={text.spread}>
              <Text style={[text.body, text.fill]}>{describePayment(payment)}</Text>
              <Button
                label="Paid"
                quiet
                accessibilityLabel={`Mark paid: ${describePayment(payment)}`}
                onPress={() => run((data) => recordSettlement(data, payment.from, payment.to, payment.amount, api.today, newId('sh'), scope))}
              />
            </View>
          ))}
        </Card>
      )}

      {entries.length > 0 && (
        <Card>
          <Text style={text.title}>Recent</Text>
          {entries.map((entry) => (
            <Row
              key={entry.id}
              title={entry.kind === 'settlement' ? `${personName(ledger, entry.paidBy)} paid ${personName(ledger, entry.shares[0].personId)}` : entry.description}
              detail={`${formatDay(entry.date)} · paid by ${personName(ledger, entry.paidBy)}${entry.group !== undefined ? ` · ${entry.group}` : ''}`}
              amount={entry.amount}
              accessibilityLabel={`Open ${entry.kind === 'settlement' ? 'payment' : entry.description}`}
              onPress={() => open({ name: 'shared-entry', id: entry.id })}
            />
          ))}
        </Card>
      )}
    </Screen>
  );
}
