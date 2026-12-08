import { useState } from 'react';
import { Share, Text, View } from 'react-native';

import { MonthKey, firstDayOf, formatMonth, lastDayOf } from '../../domain/date';
import { compareMonths } from '../../domain/insights/compare';
import {
  cashFlowCsv,
  comparisonCsv,
  dailyCsv,
  envelopesCsv,
  netWorthCsv,
  spendingCsv,
  subscriptionsCsv,
  tagsCsv,
  transactionsCsv,
} from '../../domain/insights/export';
import { detectSubscriptions } from '../../domain/insights/subscriptions';
import { Ledger } from '../../domain/model';
import { trailingMonths } from '../../domain/reports';
import { filterTransactions } from '../../domain/transactions';
import { Button, Choice, ErrorText, Heading, MonthSwitcher, Screen, text } from '../components';
import { LedgerApi } from '../useLedger';

type Report = 'transactions' | 'spending' | 'daily' | 'envelopes' | 'comparison' | 'cashflow' | 'networth' | 'subscriptions' | 'tags';

const REPORTS: readonly { value: Report; label: string }[] = [
  { value: 'transactions', label: 'Transactions' },
  { value: 'spending', label: 'Spending by category' },
  { value: 'daily', label: 'Daily spending' },
  { value: 'envelopes', label: 'Envelopes, 12 months' },
  { value: 'comparison', label: 'Month comparison' },
  { value: 'cashflow', label: 'Cash flow, 12 months' },
  { value: 'networth', label: 'Net worth, 12 months' },
  { value: 'subscriptions', label: 'Subscriptions' },
  { value: 'tags', label: 'Tags' },
];

/** The CSV for a report and the file name to suggest. */
export function buildReport(ledger: Ledger, report: Report, month: MonthKey, today: string): { name: string; csv: string } {
  const year = trailingMonths(month, 12);
  switch (report) {
    case 'transactions': {
      const rows = filterTransactions(ledger, { from: firstDayOf(month), to: lastDayOf(month) }).reverse();
      return { name: `transactions-${month}.csv`, csv: transactionsCsv(ledger, rows) };
    }
    case 'spending':
      return { name: `spending-${month}.csv`, csv: spendingCsv(ledger, month) };
    case 'daily':
      return { name: `daily-${month}.csv`, csv: dailyCsv(ledger, month) };
    case 'envelopes':
      return { name: `envelopes-${year.from}-to-${year.to}.csv`, csv: envelopesCsv(ledger, year.from, year.to) };
    case 'comparison':
      return { name: `comparison-${month}.csv`, csv: comparisonCsv(ledger, compareMonths(ledger, month, today)) };
    case 'cashflow':
      return { name: `cash-flow-${year.from}-to-${year.to}.csv`, csv: cashFlowCsv(ledger, year.from, year.to) };
    case 'networth':
      return { name: `net-worth-${year.from}-to-${year.to}.csv`, csv: netWorthCsv(ledger, year.from, year.to) };
    case 'subscriptions':
      return { name: `subscriptions-${today}.csv`, csv: subscriptionsCsv(ledger, detectSubscriptions(ledger, today)) };
    case 'tags':
      return { name: `tags-${month}.csv`, csv: tagsCsv(ledger, firstDayOf(month), lastDayOf(month)) };
  }
}

interface Props {
  api: LedgerApi;
  ledger: Ledger;
  month: MonthKey;
  onMonth: (month: MonthKey) => void;
  onDone: () => void;
}

/** Hands a report to the Android share sheet, so it can be saved to Drive, mailed or opened in a spreadsheet. */
export function ExportScreen({ api, ledger, month, onMonth, onDone }: Props) {
  const [report, setReport] = useState<Report>('transactions');
  const [error, setError] = useState<string | null>(null);
  const { name, csv } = buildReport(ledger, report, month, api.today);
  const lines = csv.trimEnd().split('\r\n');

  async function share() {
    try {
      await Share.share({ title: name, message: csv });
      setError(null);
    } catch (cause) {
      setError(`Could not share: ${cause instanceof Error ? cause.message : String(cause)}`);
    }
  }

  return (
    <Screen>
      <View style={text.spread}>
        <Heading>Export</Heading>
        <Button label="Done" quiet onPress={onDone} />
      </View>
      <Choice label="Report" options={REPORTS} value={report} onChange={setReport} />
      {report !== 'subscriptions' && <MonthSwitcher month={month} onChange={onMonth} />}
      <Text style={text.muted}>
        {name} · {lines.length - 1} row{lines.length === 2 ? '' : 's'}
        {report === 'cashflow' || report === 'networth' || report === 'envelopes' ? ` ending ${formatMonth(month)}` : ''}
      </Text>
      <Text style={[text.body, { fontFamily: 'monospace' }]} selectable numberOfLines={12}>
        {lines.slice(0, 12).join('\n')}
      </Text>
      <ErrorText>{error}</ErrorText>
      <Button label="Share CSV" onPress={share} />
    </Screen>
  );
}
