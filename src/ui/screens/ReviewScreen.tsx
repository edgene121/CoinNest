/** One calendar year at a glance, compared with the year before. */
import { useState } from 'react';
import { Text, View } from 'react-native';

import { dayParts, formatDay, formatShortMonth } from '../../domain/date';
import { formatShare } from '../../domain/money';
import { Ledger } from '../../domain/model';
import { changeBps, longestNoSpendStreak, yearReview } from '../../domain/review';
import { Bar, Button, Card, Heading, Row, Screen, text } from '../components';
import { colors, useMoney } from '../theme';

interface Props {
  ledger: Ledger;
  today: string;
  onDone: () => void;
}

const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

export function ReviewScreen({ ledger, today, onDone }: Props) {
  const { format } = useMoney();
  const [year, setYear] = useState(dayParts(today).year);
  const review = yearReview(ledger, year, today);
  const streak = longestNoSpendStreak(ledger, `${year}-01-01`, review.through);
  const name = (id: string) => ledger.categories.find((category) => category.id === id)?.name ?? '?';
  const monthMax = Math.max(1, ...review.months.flatMap((month) => [month.income, month.spending]));
  const weekdayMax = Math.max(1, ...review.weekdays);
  const change = (before: number, after: number) => {
    const bps = changeBps(before, after);
    return bps === null ? 'new' : `${bps > 0 ? '+' : ''}${formatShare(bps)}`;
  };

  return (
    <Screen>
      <View style={text.spread}>
        <Heading>Year in review</Heading>
        <Button label="Done" quiet onPress={onDone} />
      </View>
      <View style={text.spread}>
        <Button label="‹" quiet accessibilityLabel="Previous year" onPress={() => setYear(year - 1)} />
        <Text style={text.title} accessibilityRole="header">
          {year}
          {review.through < `${year}-12-31` ? ` so far` : ''}
        </Text>
        <Button label="›" quiet accessibilityLabel="Next year" disabled={year >= dayParts(today).year} onPress={() => setYear(year + 1)} />
      </View>

      <Card>
        <Row title="Income" detail={`${format(review.previous.income)} the year before`} amount={review.income} />
        <Row title="Spending" detail={`${format(review.previous.spending)} the year before`} amount={review.spending} />
        <Row title="Saved" detail={review.savingsRate === null ? undefined : `${formatShare(review.savingsRate)} of income`} amount={review.saved} colored />
        <Text style={text.muted}>
          Net worth {format(review.netWorthStart)} at the start, {format(review.netWorthEnd)} now ({format(review.netWorthEnd - review.netWorthStart, true)})
        </Text>
      </Card>

      <Card>
        <Text style={text.title}>Month by month</Text>
        {review.months.map((month) => (
          <View key={month.month} style={{ gap: 4 }}>
            <View style={text.spread}>
              <Text style={text.body}>{formatShortMonth(month.month)}</Text>
              <Text style={text.muted}>
                in {format(month.income)} · out {format(month.spending)}
              </Text>
            </View>
            <Bar value={month.income} max={monthMax} color={colors.positive} />
            <Bar value={month.spending} max={monthMax} color={colors.danger} />
          </View>
        ))}
      </Card>

      <Card>
        <Text style={text.title}>Where it went</Text>
        {review.categories.length === 0 && <Text style={text.muted}>No spending this year.</Text>}
        {review.categories.map((row) => (
          <View key={row.categoryId} style={{ gap: 4 }}>
            <Row title={name(row.categoryId)} detail={`${formatShare(row.share)} · ${change(row.before, row.spent)} on the year before`} amount={row.spent} />
            <Bar value={row.share} max={review.categories[0].share} />
          </View>
        ))}
      </Card>

      {review.payees.length > 0 && (
        <Card>
          <Text style={text.title}>Top payees</Text>
          {review.payees.map((payee) => (
            <Row key={payee.payee} title={payee.payee} detail={`${payee.count} payment${payee.count === 1 ? '' : 's'}`} amount={payee.spent} />
          ))}
        </Card>
      )}

      {review.largest.length > 0 && (
        <Card>
          <Text style={text.title}>Largest purchases</Text>
          {review.largest.map((transaction) => (
            <Row
              key={transaction.id}
              title={transaction.payee !== '' ? transaction.payee : name(transaction.categoryId ?? '')}
              detail={formatDay(transaction.date)}
              amount={transaction.amount}
            />
          ))}
        </Card>
      )}

      <Card>
        <Text style={text.title}>Habits</Text>
        <Text style={text.body}>
          {review.noSpendDays} of {review.days} days without spending
          {streak.days > 1 && streak.start !== null ? `; the longest run was ${streak.days} days from ${formatDay(streak.start)}` : ''}.
        </Text>
        {review.weekdays.map((amount, index) => (
          <View key={WEEKDAYS[index]} style={{ gap: 4 }}>
            <View style={text.spread}>
              <Text style={text.body}>{WEEKDAYS[index]}</Text>
              <Text style={text.muted}>{format(amount)}</Text>
            </View>
            <Bar value={amount} max={weekdayMax} />
          </View>
        ))}
      </Card>
    </Screen>
  );
}
