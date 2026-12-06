/** One debt's repayment schedule from today, and what extra payments would change. */
import { useState } from 'react';
import { Text, View } from 'react-native';

import { addMonths, formatMonth, formatShortMonth, monthOf } from '../../domain/date';
import { amortize, extraPaymentEffect, formatRate } from '../../domain/debts/amortization';
import { debtBalance, loanStatus } from '../../domain/debts/debts';
import { Ledger } from '../../domain/model';
import { amountToInput, parseAmount } from '../../domain/money';
import { Button, Card, ErrorText, Field, Heading, Screen, text } from '../components';
import { useMoney } from '../theme';

const SHOWN_ROWS = 24;

export function LoanScreen({ ledger, id, today, onDone }: { ledger: Ledger; id?: string; today: string; onDone: () => void }) {
  const { currency, format } = useMoney();
  const debt = ledger.debts.find((item) => item.id === id);
  const [paymentText, setPaymentText] = useState(debt === undefined ? '' : amountToInput(debt.minimum, currency));
  const [extraText, setExtraText] = useState('');
  const [showAll, setShowAll] = useState(false);
  if (debt === undefined) return null;

  const month = monthOf(today);
  const firstMonth = addMonths(month, 1);
  const balance = debtBalance(ledger, debt);
  const payment = parseAmount(paymentText, currency);
  const extra = extraText.trim() === '' ? { ok: true as const, amount: 0 } : parseAmount(extraText, currency);
  const schedule = payment.ok && balance > 0 ? amortize(balance, debt.aprBps, payment.amount, firstMonth) : null;
  const effect =
    payment.ok && extra.ok && extra.amount > 0 && balance > 0
      ? extraPaymentEffect(balance, debt.aprBps, payment.amount, firstMonth, { extraMonthly: extra.amount })
      : null;
  const status = loanStatus(ledger, debt, month);
  const rows = schedule?.ok ? (showAll ? schedule.rows : schedule.rows.slice(0, SHOWN_ROWS)) : [];

  return (
    <Screen>
      <View style={text.spread}>
        <Heading>{debt.name}</Heading>
        <Button label="Done" quiet onPress={onDone} />
      </View>
      <Card>
        <Text style={text.body}>
          Owed {format(balance)} at {formatRate(debt.aprBps)}
        </Text>
        {status !== null && (
          <Text style={status.ahead >= 0 ? text.body : text.error}>
            {status.ahead === 0
              ? 'Exactly on schedule'
              : status.ahead > 0
                ? `${format(status.ahead)} ahead of schedule`
                : `${format(-status.ahead)} behind schedule`}{' '}
            · {status.paymentsMade} payments made, {status.paymentsLeft} left in the original plan
          </Text>
        )}
      </Card>
      {balance === 0 ? (
        <Text style={text.body}>Nothing is owed.</Text>
      ) : (
        <>
          <Field label={`Monthly payment (${currency.code})`} value={paymentText} onChangeText={setPaymentText} keyboardType="decimal-pad" />
          <Field label={`Extra each month (${currency.code}, optional)`} value={extraText} onChangeText={setExtraText} keyboardType="decimal-pad" />
          <ErrorText>{!payment.ok ? payment.error : !extra.ok ? extra.error : schedule?.ok === false ? schedule.error : null}</ErrorText>
          {schedule?.ok && (
            <Card>
              <Text style={text.title}>Paid off {formatMonth(schedule.payoffMonth)}</Text>
              <Text style={text.muted}>
                {schedule.rows.length} payments · interest {format(schedule.totalInterest)} · total {format(schedule.totalPaid)}
              </Text>
              {effect !== null && (
                <Text style={text.body}>
                  With the extra: paid off {formatMonth(effect.payoffMonth)}, {effect.monthsSaved} months sooner, saving{' '}
                  {format(effect.interestSaved)} in interest.
                </Text>
              )}
            </Card>
          )}
          {rows.length > 0 && (
            <Card>
              <Text style={text.muted}>Month · payment · interest · balance after</Text>
              {rows.map((row) => (
                <Text key={row.number} style={text.body}>
                  {formatShortMonth(row.month)} · {format(row.payment)} · {format(row.interest)} · {format(row.balance)}
                </Text>
              ))}
              {schedule?.ok && schedule.rows.length > SHOWN_ROWS && !showAll && (
                <Button label={`Show all ${schedule.rows.length} payments`} quiet onPress={() => setShowAll(true)} />
              )}
            </Card>
          )}
        </>
      )}
    </Screen>
  );
}
