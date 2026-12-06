import { useState } from 'react';
import { Alert, Text, View } from 'react-native';

import { baseView } from '../../domain/currency/convert';
import { DayKey, addMonths, firstDayOf, lastDayOf, monthOf } from '../../domain/date';
import { formatShare } from '../../domain/money';
import { Ledger } from '../../domain/model';
import { deleteTag, renameTag, tagBreakdown, totalsByTag } from '../../domain/tags';
import { TransactionFilter } from '../../domain/transactions';
import { Bar, Button, Card, Choice, ErrorText, Field, Heading, Row, Screen, text } from '../components';
import { useMoney } from '../theme';
import { LedgerApi } from '../useLedger';

type Period = 'month' | 'quarter' | 'year' | 'all';

const PERIODS: readonly { value: Period; label: string }[] = [
  { value: 'month', label: 'This month' },
  { value: 'quarter', label: '3 months' },
  { value: 'year', label: '12 months' },
  { value: 'all', label: 'All time' },
];

/** The first and last day a period covers, ending with the current month. */
export function periodRange(period: Period, today: DayKey): { from: DayKey; to: DayKey } {
  const month = monthOf(today);
  const back = { month: 0, quarter: 2, year: 11, all: null }[period];
  return { from: back === null ? '0000-01-01' : firstDayOf(addMonths(month, -back)), to: lastDayOf(month) };
}

interface Props {
  api: LedgerApi;
  ledger: Ledger;
  showActivity: (filter: TransactionFilter) => void;
  onDone: () => void;
}

export function TagsScreen({ api, ledger, showActivity, onDone }: Props) {
  const { format } = useMoney();
  const [period, setPeriod] = useState<Period>('month');
  const [selected, setSelected] = useState<string | null>(null);
  const [newName, setNewName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const { from, to } = periodRange(period, api.today);
  const view = baseView(ledger);
  const totals = totalsByTag(view.ledger, from, to);
  const most = Math.max(1, ...totals.map((row) => row.spent));
  const name = (id: string) => ledger.categories.find((category) => category.id === id)?.name ?? '?';

  function choose(tag: string) {
    setSelected(selected === tag ? null : tag);
    setNewName(tag);
    setError(null);
  }

  function rename(tag: string) {
    const failure = api.change((data) => renameTag(data, tag, newName));
    if (failure !== null) return setError(failure);
    setSelected(null);
  }

  function remove(tag: string) {
    Alert.alert(`Remove #${tag}?`, 'The tag is taken off every transaction. The transactions stay.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: () => {
          api.change((data) => deleteTag(data, tag));
          setSelected(null);
        },
      },
    ]);
  }

  return (
    <Screen>
      <View style={text.spread}>
        <Heading>Tags</Heading>
        <Button label="Done" quiet onPress={onDone} />
      </View>
      <Choice label="Period" options={PERIODS} value={period} onChange={setPeriod} />
      {view.missing.length > 0 && <Text style={text.error}>Some amounts are left out: no exchange rate for {view.missing.map((item) => item.currency).join(', ')}.</Text>}
      {totals.length === 0 && (
        <Text style={text.muted}>No tagged transactions in this period. Add tags such as “vacation” in a transaction to total spending across categories.</Text>
      )}
      {totals.map((row) => (
        <Card key={row.tag}>
          <Row
            title={`#${row.tag}`}
            detail={`${row.count} transaction${row.count === 1 ? '' : 's'}${row.income > 0 ? ` · ${format(row.income)} income` : ''}`}
            amount={row.spent}
            accessibilityLabel={`#${row.tag}, ${format(row.spent)} spent. ${selected === row.tag ? 'Hide' : 'Show'} details`}
            onPress={() => choose(row.tag)}
          />
          <Bar value={row.spent} max={most} />
          {selected === row.tag && (
            <View style={{ gap: 8 }}>
              {tagBreakdown(view.ledger, row.tag, from, to).map((part) => (
                <Row key={part.categoryId} title={name(part.categoryId)} detail={formatShare(part.share)} amount={part.spent} />
              ))}
              <Button label="Show transactions" quiet onPress={() => showActivity(period === 'all' ? { tag: row.tag } : { tag: row.tag, from, to })} />
              <Field label="Rename or merge into" value={newName} onChangeText={setNewName} autoCapitalize="none" />
              <ErrorText>{error}</ErrorText>
              <View style={text.wrap}>
                <Button label="Rename" quiet onPress={() => rename(row.tag)} />
                <Button label="Remove tag" danger onPress={() => remove(row.tag)} />
              </View>
            </View>
          )}
        </Card>
      ))}
    </Screen>
  );
}
