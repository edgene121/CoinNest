/** A month calendar of expected bills and income, what is due soon, and money left between paydays. */
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Bill, billCalendar, calendarWeeks, dueSoon, payPeriods } from '../../domain/bills';
import { DayKey, MonthKey, dayParts, formatDay, monthOf } from '../../domain/date';
import { Ledger } from '../../domain/model';
import { Button, Card, Choice, Heading, MonthSwitcher, Row, Screen, text } from '../components';
import { TOUCH, amountColor, colors, useMoney } from '../theme';

interface Props {
  ledger: Ledger;
  today: DayKey;
  onDone: () => void;
}

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const LEAD = [
  { value: '3', label: '3 days' },
  { value: '7', label: 'A week' },
  { value: '14', label: 'Two weeks' },
];
const SOURCE_LABELS: Record<Bill['source'], string> = {
  recurring: 'recurring',
  planned: 'planned',
  scheduled: 'entered ahead',
  subscription: 'expected subscription',
};

export function BillsScreen({ ledger, today, onDone }: Props) {
  const { format, formatIn } = useMoney();
  const [month, setMonth] = useState<MonthKey>(monthOf(today));
  const [day, setDay] = useState<DayKey | null>(null);
  const [lead, setLead] = useState('7');
  const calendar = billCalendar(ledger, month, today);
  const soon = dueSoon(ledger, today, Number(lead));
  const periods = payPeriods(ledger, today, 4);
  const selected = day !== null && monthOf(day) === month ? calendar.get(day) : undefined;

  const billRow = (bill: Bill, withDate: boolean) => (
    <Row
      key={`${bill.source}${bill.sourceId}${bill.date}`}
      title={bill.label}
      detail={[withDate ? formatDay(bill.date) : '', SOURCE_LABELS[bill.source], bill.paid ? 'paid' : ''].filter((part) => part !== '').join(' · ')}
      amount={bill.kind === 'expense' ? -bill.amount : bill.amount}
      currency={bill.currency}
      signed={bill.kind !== 'transfer'}
    />
  );

  return (
    <Screen>
      <View style={text.spread}>
        <Heading>Bill calendar</Heading>
        <Button label="Done" quiet onPress={onDone} />
      </View>
      <MonthSwitcher month={month} onChange={setMonth} />
      <View style={styles.grid}>
        <View style={styles.week}>
          {WEEKDAYS.map((name) => (
            <Text key={name} style={[text.muted, styles.head]}>
              {name}
            </Text>
          ))}
        </View>
        {calendarWeeks(month).map((week, index) => (
          <View key={index} style={styles.week}>
            {week.map((date, cell) => {
              if (date === null) return <View key={cell} style={styles.cell} />;
              const entry = calendar.get(date);
              const net = (entry?.in ?? 0) - (entry?.out ?? 0);
              const count = entry?.bills.length ?? 0;
              return (
                <Pressable
                  key={date}
                  accessibilityRole="button"
                  accessibilityLabel={`${formatDay(date)}: ${count === 0 ? 'nothing due' : `${count} due, ${format(net, true)}`}`}
                  accessibilityState={{ selected: day === date }}
                  onPress={() => setDay(day === date ? null : date)}
                  style={[styles.cell, date === today && styles.today, day === date && styles.selected]}
                >
                  <Text style={text.body}>{dayParts(date).day}</Text>
                  {count > 0 && <View style={[styles.dot, { backgroundColor: net < 0 ? colors.danger : net > 0 ? colors.positive : colors.muted }]} />}
                </Pressable>
              );
            })}
          </View>
        ))}
      </View>

      {selected !== undefined && (
        <Card>
          <Text style={text.title}>{formatDay(selected.date)}</Text>
          {selected.bills.map((bill) => billRow(bill, false))}
        </Card>
      )}
      {day !== null && selected === undefined && monthOf(day) === month && <Text style={text.muted}>Nothing due on {formatDay(day)}.</Text>}

      <Card>
        <Text style={text.title}>Due soon</Text>
        <Choice label="Look ahead" options={LEAD} value={lead} onChange={setLead} />
        {soon.length === 0 && <Text style={text.muted}>Nothing unpaid is due.</Text>}
        {soon.map((bill) => billRow(bill, true))}
        {soon.length > 0 && (
          <Text style={text.muted}>
            Total {format(soon.filter((bill) => bill.kind === 'expense' && bill.currency === ledger.settings.currency).reduce((total, bill) => total + bill.amount, 0))}
          </Text>
        )}
      </Card>

      <Card>
        <Text style={text.title}>Between paydays</Text>
        {periods.length === 0 && <Text style={text.muted}>Add your salary as recurring income to see what is left between paydays.</Text>}
        {periods.map((period) => (
          <View key={period.start} style={{ gap: 2 }}>
            <View style={text.spread}>
              <Text style={[text.body, text.fill]}>
                {formatDay(period.start)} to {formatDay(period.end)}
              </Text>
              <Text style={[text.amount, { color: amountColor(period.left) }]}>{formatIn(period.left, undefined, true)}</Text>
            </View>
            <Text style={period.left < 0 ? text.error : text.muted}>
              Pay {format(period.income)} · {period.bills.length} bill{period.bills.length === 1 ? '' : 's'} {format(period.billTotal)}
            </Text>
          </View>
        ))}
      </Card>
    </Screen>
  );
}

const styles = StyleSheet.create({
  grid: { gap: 4 },
  week: { flexDirection: 'row', gap: 4 },
  head: { flex: 1, textAlign: 'center' },
  cell: { flex: 1, minHeight: TOUCH, borderRadius: 8, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surface, gap: 2 },
  today: { borderWidth: 1, borderColor: colors.accent },
  selected: { backgroundColor: colors.raised },
  dot: { width: 6, height: 6, borderRadius: 3 },
});
