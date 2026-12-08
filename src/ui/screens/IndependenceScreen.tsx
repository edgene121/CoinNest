/** How far savings are from paying for a year of spending, and when they could. */
import { useState } from 'react';
import { Text, View } from 'react-native';

import { parseRate } from '../../domain/debts/amortization';
import { DayKey, formatMonth } from '../../domain/date';
import {
  DEFAULT_RETURN_BPS,
  DEFAULT_WITHDRAWAL_BPS,
  formatDuration,
  independenceInputs,
  planIndependence,
} from '../../domain/independence';
import { Ledger } from '../../domain/model';
import { amountToInput, formatShare, parseAmount } from '../../domain/money';
import { Bar, Button, Card, ErrorText, Field, Heading, Row, Screen, text } from '../components';
import { colors, useMoney } from '../theme';

interface Props {
  ledger: Ledger;
  today: DayKey;
  onDone: () => void;
}

const rateInput = (bps: number) => (bps / 100).toFixed(bps % 100 === 0 ? 0 : 2);

export function IndependenceScreen({ ledger, today, onDone }: Props) {
  const { currency, format } = useMoney();
  const inputs = independenceInputs(ledger, today);
  const [spending, setSpending] = useState(amountToInput(inputs.monthlySpending * 12, currency));
  const [saving, setSaving] = useState(amountToInput(Math.max(0, inputs.monthlySaving), currency));
  const [returnRate, setReturnRate] = useState(rateInput(DEFAULT_RETURN_BPS));
  const [withdrawal, setWithdrawal] = useState(rateInput(DEFAULT_WITHDRAWAL_BPS));

  const annual = parseAmount(spending, currency);
  const monthly = parseAmount(saving, currency);
  const returnBps = parseRate(returnRate);
  const withdrawalBps = parseRate(withdrawal);
  const valid = annual.ok && monthly.ok && returnBps !== null && withdrawalBps !== null && withdrawalBps > 0;
  // A step of a tenth of the saving, at least one whole unit of the currency.
  const step = monthly.ok ? Math.max(10 ** currency.digits, Math.round(monthly.amount / 10)) : 0;
  const plan = valid ? planIndependence(inputs.start, monthly.amount, annual.amount, withdrawalBps, returnBps, today, step) : null;
  const projection = plan?.projection ?? null;

  return (
    <Screen>
      <View style={text.spread}>
        <Heading>Financial independence</Heading>
        <Button label="Done" quiet onPress={onDone} />
      </View>

      <Card>
        <Row title="Accounts" amount={inputs.accounts} />
        {inputs.investments !== 0 && <Row title="Investments" amount={inputs.investments} />}
        <Text style={text.muted}>
          {inputs.months === 0
            ? 'There is no full month yet to take spending and saving from; enter them below.'
            : `Spending and saving below are averages of the last ${inputs.months} full month${inputs.months === 1 ? '' : 's'}.`}
        </Text>
      </Card>

      <Card>
        <Field label={`Spending a year (${currency.code})`} value={spending} onChangeText={setSpending} keyboardType="decimal-pad" />
        <ErrorText>{annual.ok ? null : annual.error}</ErrorText>
        <Field label={`Saving each month (${currency.code})`} value={saving} onChangeText={setSaving} keyboardType="decimal-pad" />
        <ErrorText>{monthly.ok ? null : monthly.error}</ErrorText>
        <Field label="Return after inflation (% a year)" value={returnRate} onChangeText={setReturnRate} keyboardType="decimal-pad" />
        <ErrorText>{returnBps === null ? 'Enter the rate as a percentage, such as 5.' : null}</ErrorText>
        <Field label="Withdrawal rate (% a year)" value={withdrawal} onChangeText={setWithdrawal} keyboardType="decimal-pad" />
        <ErrorText>{withdrawalBps === null || withdrawalBps === 0 ? 'Enter a withdrawal rate above zero, such as 4.' : null}</ErrorText>
      </Card>

      {plan !== null && plan.target !== null && projection !== null && withdrawalBps !== null && (
        <Card>
          <Text style={text.muted}>Needed to withdraw {formatShare(withdrawalBps)} a year</Text>
          <Text style={text.big}>{format(plan.target)}</Text>
          <Bar value={inputs.start} max={plan.target} color={inputs.start >= plan.target ? colors.positive : colors.accent} />
          <Text style={text.body}>
            {projection.months === 0
              ? 'Already there.'
              : projection.reachedIn === null
                ? 'Not reached within fifty years at this pace.'
                : `Reached ${formatMonth(projection.reachedIn)}, in ${formatDuration(projection.months!)}: ${format(projection.contributed)} saved and ${format(projection.interest)} growth.`}
          </Text>
          {plan.soonerWithStep !== null && plan.soonerWithStep > 0 && (
            <Text style={text.muted}>
              Saving {format(step)} more each month would get there {formatDuration(plan.soonerWithStep)} sooner.
            </Text>
          )}
        </Card>
      )}
      <Text style={text.muted}>A rough guide, not advice: returns vary from year to year and the projection assumes they do not.</Text>
    </Screen>
  );
}
