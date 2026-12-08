/** Age of money, runway, debt against assets and the savings rate. */
import { Text, View } from 'react-native';

import { DayKey, formatShortMonth } from '../../domain/date';
import { AGE_SAMPLE, ageOfMoney, debtRatio, formatTenths, runway, savingsRates } from '../../domain/health';
import { formatShare } from '../../domain/money';
import { Ledger } from '../../domain/model';
import { Bar, Button, Card, Heading, Row, Screen, text } from '../components';
import { colors } from '../theme';

interface Props {
  ledger: Ledger;
  today: DayKey;
  onDone: () => void;
}

const days = (count: number) => `${count} day${count === 1 ? '' : 's'}`;

export function HealthScreen({ ledger, today, onDone }: Props) {
  const age = ageOfMoney(ledger, today);
  const cover = runway(ledger, today);
  const debt = debtRatio(ledger, today);
  const rates = savingsRates(ledger, today);
  const ageMax = Math.max(1, ...age.history.map((row) => row.days ?? 0));

  return (
    <Screen>
      <View style={text.spread}>
        <Heading>Financial health</Heading>
        <Button label="Done" quiet onPress={onDone} />
      </View>

      <Card>
        <Text style={text.title}>Age of money</Text>
        {age.days === null ? (
          <Text style={text.muted}>No spending yet.</Text>
        ) : (
          <>
            <Text style={text.big}>{days(age.days)}</Text>
            <Text style={text.muted}>
              Money spent in the last {AGE_SAMPLE} payments had arrived this long before, on average. More days means more of a buffer
              between earning and spending.
            </Text>
          </>
        )}
        {age.onCredit > 0 && (
          <Text style={text.error}>
            {age.onCredit} of the recent payments were made before the money for them had arrived.
          </Text>
        )}
        {age.history.map((row) => (
          <View key={row.month} style={{ gap: 4 }}>
            <View style={text.spread}>
              <Text style={text.body}>{formatShortMonth(row.month)}</Text>
              <Text style={text.muted}>{row.days === null ? 'no spending yet' : days(row.days)}</Text>
            </View>
            <Bar value={row.days ?? 0} max={ageMax} />
          </View>
        ))}
      </Card>

      <Card>
        <Text style={text.title}>Runway</Text>
        <Row title="Cash, bank and savings" amount={cover.liquid} />
        {cover.months > 0 && (
          <Row
            title="Average spending"
            detail={cover.months === 1 ? 'in the last full month' : `over the last ${cover.months} full months`}
            amount={cover.monthlySpending}
          />
        )}
        <Text style={text.body}>
          {cover.tenths === null
            ? 'No spending in the last full months to measure against.'
            : `Enough for ${formatTenths(cover.tenths)} months without income.`}
        </Text>
        {cover.tenths !== null && cover.tenths < 30 && (
          <Text style={text.muted}>A common aim is three to six months of spending set aside.</Text>
        )}
      </Card>

      <Card>
        <Text style={text.title}>Debt</Text>
        <Row title="Assets" amount={debt.assets} />
        <Row title="Debts" amount={debt.debts} />
        <Text style={text.body}>
          {debt.debts === 0
            ? 'No debt.'
            : debt.ratio === null
              ? 'Debts with nothing to set against them.'
              : `Debts are ${formatShare(debt.ratio)} of assets.`}
        </Text>
      </Card>

      <Card>
        <Text style={text.title}>Savings rate</Text>
        {rates.map((row) => (
          <View key={row.month} style={{ gap: 4 }}>
            <Row
              title={formatShortMonth(row.month)}
              detail={row.rate === null ? 'no income' : `${formatShare(row.rate)} of income`}
              amount={row.net}
              signed
              colored
            />
            <Bar value={Math.max(0, row.rate ?? 0)} max={10_000} color={colors.positive} />
          </View>
        ))}
      </Card>
    </Screen>
  );
}
