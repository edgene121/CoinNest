/** The amount, accounts, category and payee fields shared by the transaction and recurring editors. */
import { useState } from 'react';
import { View } from 'react-native';

import { Currency, amountToInput, parseAmount } from '../../domain/money';
import { Ledger, TransactionKind, TransactionTemplate } from '../../domain/model';
import { accountCurrency } from '../../domain/currency/convert';
import { groupOf, payeeSuggestions } from '../../domain/transactions';
import { Chip, Choice, Field, text } from '../components';
import { useMoney } from '../theme';

const KIND_OPTIONS: readonly { value: TransactionKind; label: string }[] = [
  { value: 'expense', label: 'Spending' },
  { value: 'income', label: 'Income' },
  { value: 'transfer', label: 'Transfer' },
];

export interface TemplateState {
  kind: TransactionKind;
  amount: string;
  accountId?: string;
  toAccountId?: string;
  /** What arrived, for transfers between accounts in different currencies. */
  toAmount: string;
  categoryId?: string;
  payee: string;
  note: string;
}

/** The currency of an account, by id, as the form needs it. */
export function currencyFor(ledger: Ledger, currencyOf: (code: string | undefined) => Currency, accountId: string | undefined): Currency {
  return currencyOf(accountCurrency(ledger, ledger.accounts.find((account) => account.id === accountId)));
}

export function initialTemplate(
  ledger: Ledger,
  currencyOf: (code: string | undefined) => Currency,
  from?: TransactionTemplate,
  preset: { accountId?: string; categoryId?: string } = {},
): TemplateState {
  if (from !== undefined) {
    const { toAmount, ...rest } = from;
    return {
      ...rest,
      amount: amountToInput(from.amount, currencyFor(ledger, currencyOf, from.accountId)),
      toAmount: toAmount === undefined ? '' : amountToInput(toAmount, currencyFor(ledger, currencyOf, from.toAccountId)),
    };
  }
  const open = ledger.accounts.filter((account) => !account.closed);
  const presetCategory = ledger.categories.find((category) => category.id === preset.categoryId);
  const incomeCategory = presetCategory !== undefined && groupOf(ledger.groups, presetCategory)?.kind === 'income';
  return {
    kind: incomeCategory ? 'income' : 'expense',
    amount: '',
    toAmount: '',
    accountId: open.find((account) => account.id === preset.accountId)?.id ?? open[0]?.id,
    categoryId: presetCategory?.id,
    payee: '',
    note: '',
  };
}

/** Turns the form into a template, or explains what is wrong with the amount. */
export function readTemplate(
  state: TemplateState,
  ledger: Ledger,
  currencyOf: (code: string | undefined) => Currency,
): { ok: true; template: TransactionTemplate } | { ok: false; error: string } {
  if (state.accountId === undefined) return { ok: false, error: 'Add an account first.' };
  const amount = parseAmount(state.amount, currencyFor(ledger, currencyOf, state.accountId));
  if (!amount.ok) return amount;
  let toAmount: number | undefined;
  if (crossesCurrencies(ledger, state)) {
    const received = parseAmount(state.toAmount, currencyFor(ledger, currencyOf, state.toAccountId));
    if (!received.ok) return { ok: false, error: `Amount received: ${received.error}` };
    toAmount = received.amount;
  }
  return {
    ok: true,
    template: {
      toAmount,
      kind: state.kind,
      amount: amount.amount,
      accountId: state.accountId,
      toAccountId: state.kind === 'transfer' ? state.toAccountId : undefined,
      categoryId: state.kind === 'transfer' ? undefined : state.categoryId,
      payee: state.payee,
      note: state.note,
    },
  };
}

/** Whether the form is a transfer between accounts in different currencies. */
function crossesCurrencies(ledger: Ledger, state: TemplateState): boolean {
  if (state.kind !== 'transfer' || state.toAccountId === undefined) return false;
  const currency = (id: string | undefined) => accountCurrency(ledger, ledger.accounts.find((account) => account.id === id));
  return currency(state.accountId) !== currency(state.toAccountId);
}

export function TemplateFields(props: {
  ledger: Ledger;
  state: TemplateState;
  onChange: (state: TemplateState) => void;
  /** Accounts that may appear even though closed: the ones the record already uses. */
  keepAccounts?: readonly string[];
}) {
  const { ledger, state, onChange } = props;
  const { currencyOf } = useMoney();
  const currency = currencyFor(ledger, currencyOf, state.accountId);
  const received = currencyFor(ledger, currencyOf, state.toAccountId);
  const [typingPayee, setTypingPayee] = useState(false);
  const set = (change: Partial<TemplateState>) => onChange({ ...state, ...change });

  const accounts = ledger.accounts
    .filter((account) => !account.closed || props.keepAccounts?.includes(account.id))
    .map((account) => ({ value: account.id, label: account.name }));
  // Income may go to an income category or, as a refund, back into a spending one.
  const categories = ledger.groups
    .filter((group) => state.kind === 'income' || group.kind === 'expense')
    .flatMap((group) => ledger.categories.filter((category) => category.groupId === group.id))
    .filter((category) => !category.hidden || category.id === state.categoryId)
    .map((category) => ({ value: category.id, label: category.name }));
  const suggestions = typingPayee ? payeeSuggestions(ledger.transactions, state.payee) : [];

  return (
    <View style={{ gap: 12 }}>
      <Choice label="Kind" options={KIND_OPTIONS} value={state.kind} onChange={(kind) => set({ kind })} />
      <Field
        label={`Amount (${currency.code})`}
        value={state.amount}
        onChangeText={(amount) => set({ amount })}
        keyboardType="decimal-pad"
        placeholder={currency.digits === 0 ? '0' : `0.${'0'.repeat(currency.digits)}`}
      />
      <Choice
        label={state.kind === 'transfer' ? 'From account' : 'Account'}
        options={accounts}
        value={state.accountId}
        onChange={(accountId) => set({ accountId })}
      />
      {state.kind === 'transfer' ? (
        <Choice
          label="To account"
          options={accounts.filter((account) => account.value !== state.accountId)}
          value={state.toAccountId}
          onChange={(toAccountId) => set({ toAccountId })}
        />
      ) : (
        <Choice label="Category" options={categories} value={state.categoryId} onChange={(categoryId) => set({ categoryId })} />
      )}
      {crossesCurrencies(ledger, state) && (
        <Field
          label={`Amount received (${received.code})`}
          value={state.toAmount}
          onChangeText={(toAmount) => set({ toAmount })}
          keyboardType="decimal-pad"
        />
      )}
      <Field
        label="Payee"
        value={state.payee}
        onChangeText={(payee) => {
          setTypingPayee(true);
          set({ payee });
        }}
      />
      {suggestions.length > 0 && (
        <View style={text.wrap}>
          {suggestions.map((payee) => (
            <Chip
              key={payee}
              label={payee}
              selected={false}
              onPress={() => {
                setTypingPayee(false);
                set({ payee });
              }}
            />
          ))}
        </View>
      )}
      <Field label="Note" value={state.note} onChangeText={(note) => set({ note })} multiline />
    </View>
  );
}
