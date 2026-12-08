/** A month of spending as a calendar, with the month's pace and a daily allowance. */
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { calendarWeeks } from '../../domain/bills';
import { dailySpending, envelopesAtRisk, intensity, monthPace, weekdayAverages } from '../../domain/daily';
import { DayKey, MonthKey, dayParts, formatDay, monthOf } from '../../domain/date';
import { Ledger } from '../../domain/model';
import { Bar, Button, Card, Heading, MonthSwitcher, Row, Screen, text } from '../components';
import { TOUCH, colors, useMoney } from '../theme';

interface Props {
  ledger: Ledger;
  month: MonthKey;
  onMonth: (month: MonthKey) => void;
  today: DayKey;
  onDone: () => void;
}

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
/** Fill strength for each intensity step; the amount is always in the label too. */
const SHADES = ['transparent', '#24453a', '#2f6a55', '#3b9a78', colors.accent];

export function SpendingCalendarScreen({ ledger, month, onMonth, today, onDone }: Props) {
  const { format } = useMoney();
  const [day, setDay] = useState<DayKey | null>(null);
  const daily = dailySpending(ledger, month);
  const pace = monthPace(ledger, month, today);
  const weekdays = weekdayAverages(ledger, month, today);
  const risks = envelopesAtRisk(ledger, month, today);
  const max = Math.max(0, ...[...daily.values()].map((entry) => entry.spent));
  const weekdayMax = Math.max(1, ...weekdays.map((row) => row.average));
  const selected = day !== null && monthOf(day) === month ? daily.get(day) : undefined;
  const category = (id: string | undefined) => ledger.categories.find((item) => item.id === id)?.name ?? 'Split';

  return (
    <Screen>
      <View style={text.spread}>
        <Heading>Daily spending</Heading>
        <Button label="Done" quiet onPress={onDone} />
      </View>
      <MonthSwitcher month={month} onChange={onMonth} />

      <Card>
        {pace.elapsed === 0 ? (
          <Text style={text.muted}>This month has not started yet.</Text>
        ) : (
          <>
            <Row title="Spent so far" detail={`${format(pace.perDay)} a day over ${pace.elapsed} day${pace.elapsed === 1 ? '' : 's'}`} amount={pace.spent} />
            {pace.daysLeft > 0 && <Row title="At this pace" detail="for the whole month" amount={pace.projected} />}
            <Text style={text.muted}>
              {pace.noSpendDays} of {pace.elapsed} day{pace.elapsed === 1 ? '' : 's'} without spending
              {pace.busiest !== null ? `; the most was ${format(pace.busiest.spent)} on ${formatDay(pace.busiest.date)}` : ''}.
            </Text>
          </>
        )}
        {pace.allowance !== null && (
          <Text style={text.body}>
            {format(pace.left)} left in envelopes: {format(pace.allowance)} a day for the {pace.daysLeft} day{pace.daysLeft === 1 ? '' : 's'} left.
          </Text>
        )}
      </Card>

      {risks.length > 0 && (
        <Card>
          <Text style={text.title}>On pace to run out</Text>
          {risks.map((risk) => (
            <Row
              key={risk.categoryId}
              title={category(risk.categoryId)}
              detail={`${format(risk.spent)} of ${format(risk.budgeted)} spent; empty around ${formatDay(risk.runsOutOn)}`}
              amount={risk.projectedLeft}
              colored
            />
          ))}
          <Text style={text.muted}>The amount is what each would be short at the end of the month at this pace.</Text>
        </Card>
      )}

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
              const entry = daily.get(date);
              const spent = entry?.spent ?? 0;
              const shade = intensity(spent, max);
              return (
                <Pressable
                  key={date}
                  accessibilityRole="button"
                  accessibilityLabel={`${formatDay(date)}: ${entry === undefined ? 'no spending' : `spent ${format(spent)}`}`}
                  accessibilityState={{ selected: day === date }}
                  onPress={() => setDay(day === date ? null : date)}
                  style={[styles.cell, { backgroundColor: shade === 0 ? colors.surface : SHADES[shade] }, date === today && styles.today, day === date && styles.selected]}
                >
                  <Text style={[text.body, shade === 4 && { color: colors.onAccent }]}>{dayParts(date).day}</Text>
                </Pressable>
              );
            })}
          </View>
        ))}
      </View>

      {selected !== undefined && (
        <Card>
          <View style={text.spread}>
            <Text style={text.title}>{formatDay(selected.date)}</Text>
            <Text style={text.amount}>{format(selected.spent)}</Text>
          </View>
          {selected.transactions.map((transaction) => (
            <Row
              key={transaction.id}
              title={transaction.payee === '' ? category(transaction.categoryId) : transaction.payee}
              detail={transaction.payee === '' ? undefined : category(transaction.categoryId)}
              amount={transaction.kind === 'expense' ? -transaction.amount : transaction.amount}
              signed
            />
          ))}
        </Card>
      )}
      {day !== null && selected === undefined && monthOf(day) === month && <Text style={text.muted}>No spending on {formatDay(day)}.</Text>}

      {pace.elapsed > 0 && (
        <Card>
          <Text style={text.title}>By weekday</Text>
          {weekdays.map((row, index) => (
            <View key={WEEKDAYS[index]} style={{ gap: 4 }}>
              <Row title={WEEKDAYS[index]} detail={`${format(row.spent)} over ${row.count} day${row.count === 1 ? '' : 's'}`} amount={row.average} />
              <Bar value={row.average} max={weekdayMax} />
            </View>
          ))}
        </Card>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  grid: { gap: 4 },
  week: { flexDirection: 'row', gap: 4 },
  head: { flex: 1, textAlign: 'center' },
  cell: { flex: 1, minHeight: TOUCH, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  today: { borderWidth: 1, borderColor: colors.accent },
  selected: { borderWidth: 2, borderColor: colors.text },
});
