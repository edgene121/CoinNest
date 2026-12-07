/** The portfolio: value, gains, allocation, rebalancing and the trend over a year. */
import { useState } from 'react';
import { Text, View } from 'react-native';

import { convertedBalances } from '../../domain/currency/convert';
import { addMonths, formatShortMonth, monthOf } from '../../domain/date';
import { assetClassLabel, formatQuantity } from '../../domain/investments/holdings';
import { portfolioOn, portfolioSeries, rebalance, returnBps } from '../../domain/investments/portfolio';
import { Ledger } from '../../domain/model';
import { formatShare, parseAmount } from '../../domain/money';
import { Bar, Button, Card, Choice, ErrorText, Field, Heading, Row, Screen, text } from '../components';
import type { Open } from '../Shell';
import { amountColor, colors, useMoney } from '../theme';

interface Props {
  ledger: Ledger;
  today: string;
  open: Open;
  onDone: () => void;
}

const signedShare = (bps: number | null) => (bps === null ? '' : `${bps > 0 ? '+' : ''}${formatShare(bps)}`);

export function InvestmentsScreen({ ledger, today, open, onDone }: Props) {
  const { currency, format } = useMoney();
  const [money, setMoney] = useState('');
  const [sell, setSell] = useState<'no' | 'yes'>('no');
  const portfolio = portfolioOn(ledger, today);
  const accounts = convertedBalances(ledger, today);
  const series = portfolioSeries(ledger, addMonths(monthOf(today), -11), monthOf(today));
  const seriesMax = Math.max(1, ...series.map((point) => Math.max(point.value, point.cost)));
  const parsedMoney = money.trim() === '' ? { ok: true as const, amount: 0 } : parseAmount(money, currency);
  const suggestions = parsedMoney.ok ? rebalance(portfolio, parsedMoney.amount, sell === 'yes') : [];
  const hasTargets = ledger.holdings.some((holding) => holding.targetBps !== undefined);
  const name = (id: string) => ledger.holdings.find((holding) => holding.id === id)?.name ?? '?';

  return (
    <Screen>
      <View style={text.spread}>
        <Heading>Investments</Heading>
        <Button label="Done" quiet onPress={onDone} />
      </View>
      <Button label="Add holding" onPress={() => open({ name: 'holding-edit' })} />
      {ledger.holdings.length === 0 && (
        <Text style={text.muted}>Track shares, funds or coins by units and price. Values are in {currency.code}.</Text>
      )}

      {ledger.holdings.length > 0 && (
        <Card>
          <Text style={text.muted}>Portfolio value</Text>
          <Text style={text.big} accessibilityLabel={`Portfolio value ${format(portfolio.value)}`}>
            {format(portfolio.value)}
          </Text>
          <Text style={[text.body, { color: amountColor(portfolio.unrealized) }]}>
            {format(portfolio.unrealized, true)} on a cost of {format(portfolio.cost)} {signedShare(returnBps(portfolio.unrealized, portfolio.cost))}
          </Text>
          <Text style={text.muted}>
            Realized {format(portfolio.realized, true)} · dividends {format(portfolio.dividends)}
          </Text>
          <Text style={text.muted}>Net worth with accounts: {format(accounts.total + portfolio.value)}</Text>
        </Card>
      )}

      {portfolio.positions.map((position) => {
        const { holding } = position;
        const gain = position.unrealized;
        return (
          <Card key={holding.id}>
            <Row
              title={holding.symbol === '' ? holding.name : `${holding.name} (${holding.symbol})`}
              detail={[
                `${formatQuantity(position.quantity)} units`,
                position.price === null ? 'no price yet' : `at ${format(position.price)}`,
                gain === null || position.quantity === 0 ? '' : `${format(gain, true)} ${signedShare(returnBps(gain, position.cost))}`,
              ]
                .filter((part) => part !== '')
                .join(' · ')}
              amount={position.value ?? 0}
              accessibilityLabel={`Open ${holding.name}`}
              onPress={() => open({ name: 'holding', id: holding.id })}
            />
          </Card>
        );
      })}

      {portfolio.allocation.length > 0 && (
        <Card>
          <Text style={text.title}>Allocation</Text>
          {portfolio.allocation.map((row) => (
            <View key={row.assetClass} style={{ gap: 4 }}>
              <View style={text.spread}>
                <Text style={text.body}>{assetClassLabel(row.assetClass)}</Text>
                <Text style={text.muted}>
                  {format(row.value)} · {formatShare(row.share)}
                </Text>
              </View>
              <Bar value={row.share} max={10_000} />
            </View>
          ))}
        </Card>
      )}

      {hasTargets && (
        <Card>
          <Text style={text.title}>Rebalance</Text>
          <Field label={`New money to invest (${currency.code})`} value={money} onChangeText={setMoney} keyboardType="decimal-pad" placeholder="0" />
          <ErrorText>{parsedMoney.ok ? null : parsedMoney.error}</ErrorText>
          <Choice
            label="Sell what is above target"
            options={[
              { value: 'no', label: 'No, only buy' },
              { value: 'yes', label: 'Yes' },
            ]}
            value={sell}
            onChange={setSell}
          />
          {suggestions.map((line) => (
            <Row
              key={line.holdingId}
              title={name(line.holdingId)}
              detail={`${format(line.current)} now, target ${format(line.target)}`}
              amount={line.change}
              signed
              colored
            />
          ))}
          {suggestions.length > 0 && suggestions.every((line) => line.change === 0) && <Text style={text.muted}>Nothing to change.</Text>}
        </Card>
      )}

      {portfolio.value > 0 && (
        <Card>
          <Text style={text.title}>Twelve months</Text>
          {series.map((point) => (
            <View key={point.month} style={{ gap: 4 }}>
              <View style={text.spread}>
                <Text style={text.body}>{formatShortMonth(point.month)}</Text>
                <Text style={text.muted}>
                  {format(point.value)} · cost {format(point.cost)}
                </Text>
              </View>
              <Bar value={point.value} max={seriesMax} color={point.value >= point.cost ? colors.positive : colors.danger} />
            </View>
          ))}
        </Card>
      )}
    </Screen>
  );
}
