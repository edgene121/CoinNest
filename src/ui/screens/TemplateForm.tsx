/** The amount, accounts, category and payee fields shared by the transaction and recurring editors. */
import { useState } from 'react';
import { View } from 'react-native';

import { Currency, amountToInput, parseAmount } from '../../domain/money';
import { Ledger, TransactionKind, TransactionTemplate } from '../../domain/model';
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
  categoryId?: string;
  payee: string;
  note: string;
}

export function initialTemplate(
  ledger: Ledger,
  currency: Currency,
  from?: TransactionTemplate,
  preset: { accountId?: string; categoryId?: string } = {},
): TemplateState {
  if (from !== undefined) {
    return { ...from, amount: amountToInput(from.amount, currency) };
  }
  const open = ledger.accounts.filter((account) => !account.closed);
  const presetCategory = ledger.categories.find((category) => category.id === preset.categoryId);
  const incomeCategory = presetCategory !== undefined && groupOf(ledger.groups, presetCategory)?.kind === 'income';
  return {
    kind: incomeCategory ? 'income' : 'expense',
    amount: '',
    accountId: open.find((account) => account.id === preset.accountId)?.id ?? open[0]?.id,
    categoryId: presetCategory?.id,
    payee: '',
    note: '',
  };
}

/** Turns the form into a template, or explains what is wrong with the amount. */
export function readTemplate(
  state: TemplateState,
  currency: Currency,
): { ok: true; template: TransactionTemplate } | { ok: false; error: string } {
  const amount = parseAmount(state.amount, currency);
  if (!amount.ok) return amount;
  if (state.accountId === undefined) return { ok: false, error: 'Add an account first.' };
  return {
    ok: true,
    template: {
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

export function TemplateFields(props: {
  ledger: Ledger;
  state: TemplateState;
  onChange: (state: TemplateState) => void;
  /** Accounts that may appear even though closed: the ones the record already uses. */
  keepAccounts?: readonly string[];
}) {
  const { ledger, state, onChange } = props;
  const { currency } = useMoney();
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
