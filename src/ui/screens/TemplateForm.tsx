/** The amount, accounts, category and payee fields shared by the transaction and recurring editors. */
import { useState } from 'react';
import { Text, View } from 'react-native';

import { Currency, ParseResult, amountToInput, parseAmount } from '../../domain/money';
import { Ledger, Split, TransactionKind, TransactionTemplate } from '../../domain/model';
import { accountCurrency } from '../../domain/currency/convert';
import { unallocated } from '../../domain/splits';
import { parseTags, tagSuggestions } from '../../domain/tags';
import { groupOf, payeeSuggestions } from '../../domain/transactions';
import { Button, Card, Chip, Choice, Field, text } from '../components';
import { useMoney } from '../theme';

const KIND_OPTIONS: readonly { value: TransactionKind; label: string }[] = [
  { value: 'expense', label: 'Spending' },
  { value: 'income', label: 'Income' },
  { value: 'transfer', label: 'Transfer' },
];

/** One part of a split as typed. */
export interface SplitInput {
  categoryId?: string;
  amount: string;
  note: string;
}

export interface TemplateState {
  kind: TransactionKind;
  amount: string;
  accountId?: string;
  toAccountId?: string;
  /** What arrived, for transfers between accounts in different currencies. */
  toAmount: string;
  categoryId?: string;
  /** Empty unless the amount is split between categories. */
  splits: SplitInput[];
  payee: string;
  note: string;
  /** Tags as typed, separated by commas or spaces. */
  tags: string;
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
    const currency = currencyFor(ledger, currencyOf, from.accountId);
    return {
      kind: from.kind,
      amount: amountToInput(from.amount, currency),
      accountId: from.accountId,
      toAccountId: from.toAccountId,
      toAmount: from.toAmount === undefined ? '' : amountToInput(from.toAmount, currencyFor(ledger, currencyOf, from.toAccountId)),
      categoryId: from.categoryId,
      splits: (from.splits ?? []).map((part) => ({ categoryId: part.categoryId, amount: amountToInput(part.amount, currency), note: part.note })),
      payee: from.payee,
      note: from.note,
      tags: (from.tags ?? []).join(', '),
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
    splits: [],
    payee: '',
    note: '',
    tags: '',
  };
}

/** Turns the form into a template, or explains what is wrong with the amount. */
export function readTemplate(
  state: TemplateState,
  ledger: Ledger,
  currencyOf: (code: string | undefined) => Currency,
): { ok: true; template: TransactionTemplate } | { ok: false; error: string } {
  if (state.accountId === undefined) return { ok: false, error: 'Add an account first.' };
  const currency = currencyFor(ledger, currencyOf, state.accountId);
  const amount = parseAmount(state.amount, currency);
  if (!amount.ok) return amount;
  let splits: Split[] | undefined;
  if (state.kind !== 'transfer' && state.splits.length > 0) {
    splits = [];
    for (const [index, part] of state.splits.entries()) {
      const parsed = parseAmount(part.amount, currency);
      if (!parsed.ok) return { ok: false, error: `Part ${index + 1}: ${parsed.error}` };
      if (part.categoryId === undefined) return { ok: false, error: `Choose a category for part ${index + 1}.` };
      splits.push({ categoryId: part.categoryId, amount: parsed.amount, note: part.note.trim() });
    }
  }
  const tags = parseTags(state.tags);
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
      categoryId: state.kind === 'transfer' || splits !== undefined ? undefined : state.categoryId,
      splits,
      payee: state.payee,
      note: state.note,
      tags: tags.length > 0 ? tags : undefined,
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
  const [typingTags, setTypingTags] = useState(false);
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
  const typedTags = state.tags.split(/[\s,;]+/);
  const fragment = typedTags[typedTags.length - 1];
  const tagHints = typingTags ? tagSuggestions(ledger, fragment, parseTags(typedTags.slice(0, -1).join(' '))) : [];
  const pickTag = (tag: string) => {
    const before = state.tags.slice(0, state.tags.length - fragment.length);
    set({ tags: `${before}${tag}, ` });
  };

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
        <SplitFields state={state} categories={categories} currency={currency} onChange={set} />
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
      <Field
        label="Tags"
        value={state.tags}
        placeholder="vacation, work"
        autoCapitalize="none"
        onChangeText={(tags) => {
          setTypingTags(true);
          set({ tags });
        }}
      />
      {tagHints.length > 0 && (
        <View style={text.wrap}>
          {tagHints.map((tag) => (
            <Chip key={tag} label={`#${tag}`} selected={false} onPress={() => pickTag(tag)} />
          ))}
        </View>
      )}
    </View>
  );
}

/** One category, or several parts that each have a category, an amount and a note. */
function SplitFields(props: {
  state: TemplateState;
  categories: readonly { value: string; label: string }[];
  currency: Currency;
  onChange: (change: Partial<TemplateState>) => void;
}) {
  const { state, categories, currency, onChange } = props;
  if (state.splits.length === 0) {
    return (
      <View style={{ gap: 8 }}>
        <Choice label="Category" options={categories} value={state.categoryId} onChange={(categoryId) => onChange({ categoryId })} />
        <View style={text.wrap}>
          <Button
            label="Split between categories"
            quiet
            onPress={() =>
              onChange({
                splits: [
                  { categoryId: state.categoryId, amount: state.amount, note: '' },
                  { amount: '', note: '' },
                ],
              })
            }
          />
        </View>
      </View>
    );
  }

  const setPart = (index: number, change: Partial<SplitInput>) =>
    onChange({ splits: state.splits.map((part, at) => (at === index ? { ...part, ...change } : part)) });
  const removePart = (index: number) => {
    const rest = state.splits.filter((_, at) => at !== index);
    // A single part is just a category.
    onChange(rest.length === 1 ? { splits: [], categoryId: rest[0].categoryId } : { splits: rest });
  };
  const total = parseAmount(state.amount, currency);
  // A part not filled in yet counts as nothing.
  const parts = state.splits.map((part): ParseResult => (part.amount.trim() === '' ? { ok: true, amount: 0 } : parseAmount(part.amount, currency)));
  const left =
    total.ok && parts.every((part) => part.ok)
      ? unallocated(
          total.amount,
          parts.map((part) => ({ amount: part.ok ? part.amount : 0 })),
        )
      : null;
  const leftText =
    left === null
      ? 'Enter every amount to see what is left.'
      : left === 0
        ? 'The parts add up to the amount.'
        : left > 0
          ? `${amountToInput(left, currency)} ${currency.code} still to split.`
          : `The parts are ${amountToInput(-left, currency)} ${currency.code} over the amount.`;

  return (
    <View style={{ gap: 8 }}>
      <Text style={text.muted}>Split between categories</Text>
      {state.splits.map((part, index) => (
        <Card key={index}>
          <Choice label={`Part ${index + 1} category`} options={categories} value={part.categoryId} onChange={(categoryId) => setPart(index, { categoryId })} />
          <Field
            label={`Part ${index + 1} amount`}
            value={part.amount}
            keyboardType="decimal-pad"
            onChangeText={(amount) => setPart(index, { amount })}
          />
          <Field label={`Part ${index + 1} note`} value={part.note} onChangeText={(note) => setPart(index, { note })} />
          <Button label="Remove part" quiet accessibilityLabel={`Remove part ${index + 1}`} onPress={() => removePart(index)} />
        </Card>
      ))}
      <Text style={left === null || left === 0 ? text.muted : text.error} accessibilityLiveRegion="polite">
        {leftText}
      </Text>
      <View style={text.wrap}>
        <Button
          label="Add part"
          quiet
          onPress={() =>
            onChange({ splits: [...state.splits, { amount: left !== null && left > 0 ? amountToInput(left, currency) : '', note: '' }] })
          }
        />
        <Button label="Use one category" quiet onPress={() => onChange({ splits: [], categoryId: state.splits[0].categoryId })} />
      </View>
    </View>
  );
}
