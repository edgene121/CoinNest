/** Every payee with totals, and tools to rename, merge or recategorize one. */
import { useState } from 'react';
import { Text, View } from 'react-native';

import { expenseCategories } from '../../domain/budget';
import { formatDay } from '../../domain/date';
import { Ledger } from '../../domain/model';
import { PayeeSort, payeeSummaries, recategorizePayee, renameImpact, renamePayee, searchPayees, sortPayees } from '../../domain/payees';
import { TransactionFilter } from '../../domain/transactions';
import { Button, Card, Choice, ErrorText, Field, Heading, Row, Screen, text } from '../components';
import { useMoney } from '../theme';
import { LedgerApi } from '../useLedger';

interface Props {
  api: LedgerApi;
  ledger: Ledger;
  onDone: () => void;
  showActivity: (filter: TransactionFilter) => void;
}

const SORTS: readonly { value: PayeeSort; label: string }[] = [
  { value: 'spent', label: 'Most spent' },
  { value: 'count', label: 'Most often' },
  { value: 'recent', label: 'Latest' },
  { value: 'name', label: 'A to Z' },
];

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;

export function PayeesScreen({ api, ledger, onDone, showActivity }: Props) {
  const { format } = useMoney();
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<PayeeSort>('spent');
  const [selected, setSelected] = useState<string | null>(null);
  const [newName, setNewName] = useState('');
  const [category, setCategory] = useState<string | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const payees = sortPayees(searchPayees(payeeSummaries(ledger), search), sort);
  const categoryName = (id: string | undefined) => ledger.categories.find((item) => item.id === id)?.name ?? '';
  const categories = expenseCategories(ledger)
    .filter((item) => !item.hidden)
    .map((item) => ({ value: item.id, label: item.name }));

  function select(key: string, name: string) {
    setSelected(selected === key ? null : key);
    setNewName(name);
    setCategory(undefined);
    setError(null);
  }

  function rename(from: string) {
    const failure = api.change((data) => renamePayee(data, from, newName));
    if (failure !== null) return setError(failure);
    setSelected(null);
  }

  function recategorize(payee: string) {
    if (category === undefined) return setError('Choose a category.');
    const failure = api.change((data) => recategorizePayee(data, payee, category));
    if (failure !== null) return setError(failure);
    setSelected(null);
  }

  return (
    <Screen>
      <View style={text.spread}>
        <Heading>Payees</Heading>
        <Button label="Done" quiet onPress={onDone} />
      </View>
      <Field label="Find a payee" value={search} onChangeText={setSearch} autoCapitalize="none" />
      <Choice label="Sort by" options={SORTS} value={sort} onChange={setSort} />
      {payees.length === 0 && <Text style={text.muted}>{search.trim() === '' ? 'Payees appear here once transactions name them.' : 'No payee matches.'}</Text>}
      {payees.map((payee) => {
        const open = selected === payee.key;
        const impact = open ? renameImpact(ledger, payee.name) : null;
        return (
          <Card key={payee.key}>
            <Row
              title={payee.name}
              detail={[
                plural(payee.count, 'payment'),
                `last ${formatDay(payee.last)}`,
                payee.categoryId !== undefined ? categoryName(payee.categoryId) : '',
                payee.received > 0 ? `received ${format(payee.received)}` : '',
              ]
                .filter((part) => part !== '')
                .join(' · ')}
              amount={payee.spent}
              accessibilityLabel={`${payee.name}, ${format(payee.spent)} spent. Manage`}
              onPress={() => select(payee.key, payee.name)}
            />
            {open && impact !== null && (
              <View style={{ gap: 8 }}>
                {payee.spent > 0 && <Text style={text.muted}>About {format(payee.monthlyAverage)} a month since {formatDay(payee.first)}.</Text>}
                <Button label="Show transactions" quiet onPress={() => showActivity({ text: payee.name })} />
                <Field label={`Rename ${payee.name}`} value={newName} onChangeText={setNewName} />
                <Text style={text.muted}>
                  Changes {plural(impact.transactions, 'transaction')}
                  {impact.recurring > 0 ? `, ${plural(impact.recurring, 'recurring rule')}` : ''}
                  {impact.rules > 0 ? `, ${plural(impact.rules, 'categorization rule')}` : ''}. Using another payee’s name merges the two.
                </Text>
                <Button label="Rename" onPress={() => rename(payee.name)} />
                <Choice label="Move all of its spending to" options={categories} value={category} onChange={setCategory} />
                <Button label="Recategorize" quiet onPress={() => recategorize(payee.name)} />
                <ErrorText>{error}</ErrorText>
              </View>
            )}
          </Card>
        );
      })}
    </Screen>
  );
}
