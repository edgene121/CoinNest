/** Paste a CSV statement, check how it is read, choose rows and import them. */
import { useMemo, useState } from 'react';
import { Alert, Switch, Text, View } from 'react-native';

import { expenseCategories } from '../../domain/budget';
import { formatDay } from '../../domain/date';
import { readCsv } from '../../domain/import/csv';
import { DATE_FORMATS } from '../../domain/import/formats';
import { AmountColumns, ColumnMapping } from '../../domain/import/mapping';
import {
  PreviewRow,
  RowStatus,
  applyImport,
  prepareStatement,
  previewImport,
  remainingFromImport,
  summarizePreview,
  undoImport,
} from '../../domain/import/statement';
import { Ledger } from '../../domain/model';
import { Button, Card, Choice, ErrorText, Field, Heading, Row, Screen, text } from '../components';
import { colors, useMoney } from '../theme';
import { LedgerApi, newId } from '../useLedger';

const STATUS_LABELS: Record<RowStatus, string> = {
  new: 'New',
  duplicate: 'Already recorded',
  possible: 'Possibly recorded',
  uncategorized: 'Needs a category',
  error: 'Unreadable',
};

const AMOUNT_MODES = [
  { value: 'signed', label: 'One column' },
  { value: 'split', label: 'Out and in columns' },
  { value: 'direction', label: 'Amount and type' },
] as const;

interface Props {
  api: LedgerApi;
  ledger: Ledger;
  onDone: () => void;
}

export function ImportScreen({ api, ledger, onDone }: Props) {
  const { currency, format } = useMoney();
  const openAccounts = ledger.accounts.filter((account) => !account.closed);
  const [csvText, setCsvText] = useState('');
  const [accountId, setAccountId] = useState<string | undefined>(openAccounts[0]?.id);
  const [mapping, setMapping] = useState<ColumnMapping | null>(null);
  const [fallbackExpense, setFallbackExpense] = useState<string | undefined>();
  const [changes, setChanges] = useState<Record<number, Partial<PreviewRow>>>({});
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const prepared = useMemo(() => (csvText.trim() === '' ? null : prepareStatement(ledger, readCsv(csvText))), [ledger, csvText]);
  const active = mapping ?? prepared?.mapping ?? null;
  const width = prepared === null ? 0 : Math.max(0, ...prepared.rows.map((row) => row.length));
  const columns = Array.from({ length: width }, (_, column) => ({
    value: String(column),
    label: prepared?.header[column]?.trim() || `Column ${column + 1}`,
  }));
  const fallbackIncome = ledger.categories.find((category) => category.id === 'c-other-income' && !category.hidden)?.id;

  const preview =
    prepared !== null && active !== null && accountId !== undefined
      ? previewImport(ledger, prepared.data, active, currency, { accountId, fallbackExpense, fallbackIncome }).map((row) => ({
          ...row,
          ...changes[row.index],
        }))
      : [];
  const summary = summarizePreview(preview);

  const update = (change: Partial<ColumnMapping>) => {
    if (active === null) return;
    setMapping({ ...active, ...change });
    setChanges({});
  };
  const setAmount = (amount: AmountColumns) => update({ amount });
  /** Changes one field of the current amount layout; the field names come from that layout. */
  const patchAmount = (change: Partial<Record<'column' | 'debit' | 'credit' | 'direction', number>> | { invert: boolean }) => {
    if (active !== null) setAmount({ ...active.amount, ...change } as AmountColumns);
  };
  const column = (value: string) => Number(value);

  function changeAmountMode(mode: AmountColumns['mode']) {
    if (active === null) return;
    const first = active.amount.mode === 'split' ? active.amount.debit : active.amount.column;
    const other = Math.min(width - 1, first + 1);
    if (mode === 'signed') setAmount({ mode, column: first, invert: false });
    else if (mode === 'split') setAmount({ mode, debit: first, credit: other });
    else setAmount({ mode, column: first, direction: other });
  }

  function runImport() {
    if (prepared === null || active === null || accountId === undefined) return;
    const importId = newId('imp');
    let added = 0;
    const failure = api.change((data, today) => {
      const result = applyImport(data, preview, { accountId, importId, today, header: prepared.header, mapping: active });
      added = result.added;
      return result.ledger;
    });
    if (failure !== null) return setError(failure);
    setNotice(added === 0 ? 'Nothing was selected.' : `Imported ${added} transaction${added === 1 ? '' : 's'}.`);
    setCsvText('');
    setMapping(null);
    setChanges({});
    setError(null);
  }

  function undo(importId: string, count: number) {
    Alert.alert('Undo this import?', `Its ${count} remaining transaction${count === 1 ? '' : 's'} will be deleted.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Undo import', style: 'destructive', onPress: () => api.change((data) => undoImport(data, importId)) },
    ]);
  }

  const categoryOptions = (row: PreviewRow) =>
    ledger.groups
      .filter((group) => (row.read?.amount ?? 0) > 0 || group.kind === 'expense')
      .flatMap((group) => ledger.categories.filter((category) => category.groupId === group.id && !category.hidden))
      .map((category) => ({ value: category.id, label: category.name }));

  return (
    <Screen>
      <View style={text.spread}>
        <Heading>Import statement</Heading>
        <Button label="Done" quiet onPress={onDone} />
      </View>
      {notice !== null && <Text style={text.body} accessibilityLiveRegion="polite">{notice}</Text>}
      {openAccounts.length === 0 ? (
        <Text style={text.body}>Add an account first.</Text>
      ) : (
        <Choice label="Into account" options={openAccounts.map((a) => ({ value: a.id, label: a.name }))} value={accountId} onChange={setAccountId} />
      )}
      <Field
        label="Statement CSV"
        value={csvText}
        onChangeText={(value) => {
          setCsvText(value);
          setMapping(null);
          setChanges({});
          setNotice(null);
        }}
        multiline
        placeholder="Paste the CSV text exported from your bank"
        style={{ minHeight: 120, textAlignVertical: 'top' }}
      />

      {prepared !== null && active === null && (
        <Text style={text.error}>No column of dates was found. Is this a CSV statement?</Text>
      )}
      {prepared !== null && active !== null && (
        <Card>
          <Text style={text.title}>How the statement is read</Text>
          {prepared.remembered && <Text style={text.muted}>Using the layout remembered from your last import of this kind.</Text>}
          <Choice label="Date column" options={columns} value={String(active.date)} onChange={(v) => update({ date: column(v) })} />
          <Choice
            label="Date format"
            options={DATE_FORMATS.map((item) => ({ value: item.format, label: item.label }))}
            value={active.dateFormat}
            onChange={(dateFormat) => update({ dateFormat })}
          />
          {prepared.dateFormats.length > 1 && (
            <Text style={text.error}>These dates could be day-first or month-first. Check the date format.</Text>
          )}
          <Choice label="Payee column" options={columns} value={String(active.payee)} onChange={(v) => update({ payee: column(v) })} />
          <Choice label="Amounts" options={AMOUNT_MODES} value={active.amount.mode} onChange={changeAmountMode} />
          {active.amount.mode === 'split' ? (
            <>
              <Choice label="Money out column" options={columns} value={String(active.amount.debit)} onChange={(v) => patchAmount({ debit: column(v) })} />
              <Choice label="Money in column" options={columns} value={String(active.amount.credit)} onChange={(v) => patchAmount({ credit: column(v) })} />
            </>
          ) : (
            <Choice
              label="Amount column"
              options={columns}
              value={String(active.amount.column)}
              onChange={(v) => patchAmount({ column: column(v) })}
            />
          )}
          {active.amount.mode === 'direction' && (
            <Choice label="Type column" options={columns} value={String(active.amount.direction)} onChange={(v) => patchAmount({ direction: column(v) })} />
          )}
          {active.amount.mode === 'signed' && (
            <View style={text.spread}>
              <Text style={[text.body, text.fill]}>Purchases are positive (as on many card statements)</Text>
              <Switch
                accessibilityLabel="Purchases are positive"
                value={active.amount.invert}
                onValueChange={(invert) => patchAmount({ invert })}
                trackColor={{ false: colors.border, true: colors.accent }}
              />
            </View>
          )}
          <Choice
            label="Decimal mark"
            options={[{ value: '.', label: '1,234.56' }, { value: ',', label: '1.234,56' }] as const}
            value={active.decimal}
            onChange={(decimal) => update({ decimal })}
          />
          <Choice
            label="Category for spending no rule recognizes"
            options={expenseCategories(ledger).filter((c) => !c.hidden).map((c) => ({ value: c.id, label: c.name }))}
            value={fallbackExpense}
            onChange={setFallbackExpense}
          />
        </Card>
      )}

      {preview.length > 0 && (
        <Card>
          <Text style={text.title}>
            {summary.selected} of {summary.total} rows selected · net {format(summary.net, true)}
          </Text>
          <Text style={text.muted}>
            {(Object.keys(STATUS_LABELS) as RowStatus[])
              .filter((status) => summary.byStatus[status] > 0)
              .map((status) => `${STATUS_LABELS[status]}: ${summary.byStatus[status]}`)
              .join(' · ')}
          </Text>
          {preview.map((row) => (
            <View key={row.index} style={{ gap: 6 }}>
              <View style={text.spread}>
                <Switch
                  accessibilityLabel={`Import row ${row.index + 1}`}
                  value={row.selected}
                  disabled={row.read === undefined || row.categoryId === undefined}
                  onValueChange={(selected) => setChanges({ ...changes, [row.index]: { ...changes[row.index], selected } })}
                  trackColor={{ false: colors.border, true: colors.accent }}
                />
                <View style={text.fill}>
                  <Row
                    title={row.payee || row.read?.payee || `Row ${row.index + 1}`}
                    detail={[
                      row.read !== undefined ? formatDay(row.read.date) : row.error,
                      STATUS_LABELS[row.status],
                      ledger.categories.find((category) => category.id === row.categoryId)?.name,
                      row.categorySource === 'rule' ? 'by rule' : row.categorySource === 'history' ? 'as before' : undefined,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                    amount={row.read?.amount}
                    signed
                  />
                </View>
              </View>
              {row.status === 'uncategorized' && row.categoryId === undefined && (
                <Choice
                  label={`Category for row ${row.index + 1}`}
                  options={categoryOptions(row)}
                  value={row.categoryId}
                  onChange={(categoryId) => setChanges({ ...changes, [row.index]: { categoryId, selected: true } })}
                />
              )}
            </View>
          ))}
          <ErrorText>{error}</ErrorText>
          <Button label={`Import ${summary.selected} transaction${summary.selected === 1 ? '' : 's'}`} disabled={summary.selected === 0} onPress={runImport} />
        </Card>
      )}

      {ledger.imports.length > 0 && (
        <Card>
          <Text style={text.title}>Past imports</Text>
          {[...ledger.imports].reverse().map((record) => {
            const remaining = remainingFromImport(ledger, record.id);
            const account = ledger.accounts.find((item) => item.id === record.accountId)?.name ?? '?';
            return (
              <View key={record.id} style={text.spread}>
                <Text style={[text.body, text.fill]}>
                  {formatDay(record.importedOn)} · {account} · {remaining} of {record.count} remaining
                </Text>
                <Button label="Undo" quiet accessibilityLabel={`Undo import of ${formatDay(record.importedOn)}`} onPress={() => undo(record.id, remaining)} />
              </View>
            );
          })}
        </Card>
      )}
    </Screen>
  );
}
