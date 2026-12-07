/** One holding: its position, lots and trades, with forms to record trades and prices. */
import { useState } from 'react';
import { Text, View } from 'react-native';

import { formatDay, isDayKey } from '../../domain/date';
import {
  TradeDraft,
  addTrade,
  assetClassLabel,
  deleteQuote,
  deleteTrade,
  deleteTradeError,
  formatQuantity,
  parseQuantity,
  setQuote,
} from '../../domain/investments/holdings';
import { replayLots, sortTrades } from '../../domain/investments/lots';
import { positionOf, returnBps } from '../../domain/investments/portfolio';
import { Ledger, Trade } from '../../domain/model';
import { formatShare, parseAmount } from '../../domain/money';
import { Button, Card, Choice, ErrorText, Field, Heading, Row, Screen, text } from '../components';
import type { Open } from '../Shell';
import { useMoney } from '../theme';
import { LedgerApi, newId } from '../useLedger';

interface Props {
  api: LedgerApi;
  ledger: Ledger;
  id: string;
  open: Open;
  onDone: () => void;
}

const KINDS: readonly { value: Trade['kind']; label: string }[] = [
  { value: 'buy', label: 'Buy' },
  { value: 'sell', label: 'Sell' },
  { value: 'dividend', label: 'Dividend' },
];

export function HoldingScreen({ api, ledger, id, open, onDone }: Props) {
  const { currency, format } = useMoney();
  const holding = ledger.holdings.find((item) => item.id === id);
  const [kind, setKind] = useState<Trade['kind']>('buy');
  const [date, setDate] = useState(api.today);
  const [units, setUnits] = useState('');
  const [amount, setAmount] = useState('');
  const [fee, setFee] = useState('');
  const [priceDate, setPriceDate] = useState(api.today);
  const [price, setPrice] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [priceError, setPriceError] = useState<string | null>(null);

  if (holding === undefined) return null;
  const position = positionOf(ledger, holding, api.today);
  const trades = sortTrades(ledger.trades.filter((trade) => trade.holdingId === id)).reverse();
  const replay = replayLots(ledger.trades.filter((trade) => trade.holdingId === id));
  const lots = replay.ok ? replay.lots : [];
  const quotes = ledger.quotes.filter((quote) => quote.holdingId === id).sort((a, b) => (a.date < b.date ? 1 : -1));

  function recordTrade() {
    const total = parseAmount(amount, currency);
    if (!total.ok) return setError(`Amount: ${total.error}`);
    const fees = fee.trim() === '' ? { ok: true as const, amount: 0 } : parseAmount(fee, currency);
    if (!fees.ok) return setError(`Fee: ${fees.error}`);
    let quantity = 0;
    if (kind !== 'dividend') {
      const parsed = parseQuantity(units);
      if (parsed === null) return setError('Enter the units as a number, such as 3 or 0.25.');
      quantity = parsed;
    }
    const draft: TradeDraft = { holdingId: id, date: date.trim(), kind, quantity, amount: total.amount, fee: fees.amount };
    const failure = api.change((data) => addTrade(data, draft, newId('tr')));
    if (failure !== null) return setError(failure);
    setUnits('');
    setAmount('');
    setFee('');
    setError(null);
  }

  function recordPrice() {
    const parsed = parseAmount(price, currency);
    if (!parsed.ok) return setPriceError(parsed.error);
    if (!isDayKey(priceDate.trim())) return setPriceError('Enter the date as YYYY-MM-DD.');
    const failure = api.change((data) => setQuote(data, id, priceDate.trim(), parsed.amount, newId('q')));
    if (failure !== null) return setPriceError(failure);
    setPrice('');
    setPriceError(null);
  }

  const describeTrade = (trade: Trade) => {
    const fees = trade.fee > 0 ? ` · fee ${format(trade.fee)}` : '';
    if (trade.kind === 'dividend') return `Dividend${fees}`;
    return `${trade.kind === 'buy' ? 'Bought' : 'Sold'} ${formatQuantity(trade.quantity)}${fees}`;
  };

  return (
    <Screen>
      <View style={text.spread}>
        <Heading>{holding.name}</Heading>
        <Button label="Done" quiet onPress={onDone} />
      </View>
      <Text style={text.muted}>
        {assetClassLabel(holding.assetClass)}
        {holding.symbol !== '' ? ` · ${holding.symbol}` : ''}
        {holding.targetBps !== undefined ? ` · target ${formatShare(holding.targetBps)}` : ''}
      </Text>
      <Button label="Edit holding" quiet onPress={() => open({ name: 'holding-edit', id })} />

      <Card>
        <Text style={text.big}>{format(position.value ?? 0)}</Text>
        <Text style={text.body}>
          {formatQuantity(position.quantity)} units{position.price !== null ? ` at ${format(position.price)} (${formatDay(position.priceDate!)})` : ''}
        </Text>
        <Text style={text.muted}>
          Cost {format(position.cost)}
          {position.unrealized !== null && position.quantity > 0
            ? ` · unrealized ${format(position.unrealized, true)} (${formatShare(returnBps(position.unrealized, position.cost) ?? 0)})`
            : ''}
        </Text>
        <Text style={text.muted}>
          Realized {format(position.realized, true)} · dividends {format(position.dividends)}
        </Text>
      </Card>

      <Card>
        <Text style={text.title}>Record a trade</Text>
        <Choice label="Trade" options={KINDS} value={kind} onChange={setKind} />
        <Field label="Trade date (YYYY-MM-DD)" value={date} onChangeText={setDate} autoCapitalize="none" />
        {kind !== 'dividend' && <Field label="Units" value={units} onChangeText={setUnits} keyboardType="decimal-pad" />}
        <Field
          label={`${kind === 'buy' ? 'Paid' : 'Received'}, before fees (${currency.code})`}
          value={amount}
          onChangeText={setAmount}
          keyboardType="decimal-pad"
        />
        <Field label={`Fee (${currency.code}, optional)`} value={fee} onChangeText={setFee} keyboardType="decimal-pad" />
        <ErrorText>{error}</ErrorText>
        <Button label="Record trade" onPress={recordTrade} />
      </Card>

      <Card>
        <Text style={text.title}>Record a price</Text>
        <Field label="Price date (YYYY-MM-DD)" value={priceDate} onChangeText={setPriceDate} autoCapitalize="none" />
        <Field label={`Price per unit (${currency.code})`} value={price} onChangeText={setPrice} keyboardType="decimal-pad" />
        <ErrorText>{priceError}</ErrorText>
        <Button label="Record price" onPress={recordPrice} />
        {quotes.slice(0, 5).map((quote) => (
          <View key={quote.id} style={text.spread}>
            <Text style={[text.muted, text.fill]}>
              {formatDay(quote.date)}: {format(quote.price)}
            </Text>
            <Button label="Delete" quiet accessibilityLabel={`Delete price of ${formatDay(quote.date)}`} onPress={() => api.change((data) => deleteQuote(data, quote.id))} />
          </View>
        ))}
      </Card>

      {lots.length > 0 && (
        <Card>
          <Text style={text.title}>Lots held</Text>
          <Text style={text.muted}>Sales take units from the oldest lot first.</Text>
          {lots.map((lot) => (
            <Row key={lot.tradeId} title={`${formatQuantity(lot.quantity)} units`} detail={`bought ${formatDay(lot.date)}`} amount={lot.cost} />
          ))}
        </Card>
      )}

      {trades.length > 0 && (
        <Card>
          <Text style={text.title}>Trades</Text>
          {trades.map((trade) => {
            const blocked = deleteTradeError(ledger, trade.id);
            const sale = replay.ok ? replay.sales.find((item) => item.tradeId === trade.id) : undefined;
            return (
              <View key={trade.id} style={{ gap: 4 }}>
                <Row
                  title={describeTrade(trade)}
                  detail={`${formatDay(trade.date)}${sale !== undefined ? ` · gain ${format(sale.gain, true)}` : ''}`}
                  amount={trade.kind === 'buy' ? -trade.amount : trade.amount}
                  signed
                />
                {blocked === null && (
                  <Button
                    label="Delete trade"
                    quiet
                    accessibilityLabel={`Delete trade of ${formatDay(trade.date)}`}
                    onPress={() => api.change((data) => deleteTrade(data, trade.id))}
                  />
                )}
              </View>
            );
          })}
        </Card>
      )}
    </Screen>
  );
}
