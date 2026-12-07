import { ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, TextInputProps, View } from 'react-native';

import { MonthKey, addMonths, formatMonth } from '../domain/date';
import { Money } from '../domain/money';
import { TOUCH, amountColor, colors, useMoney } from './theme';

export function Screen({ children }: { children: ReactNode }) {
  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.screenContent} keyboardShouldPersistTaps="handled">
      {children}
    </ScrollView>
  );
}

export function Card({ children }: { children: ReactNode }) {
  return <View style={styles.card}>{children}</View>;
}

export function Heading({ children }: { children: ReactNode }) {
  return (
    <Text style={styles.heading} accessibilityRole="header">
      {children}
    </Text>
  );
}

export function Button(props: {
  label: string;
  onPress: () => void;
  quiet?: boolean;
  danger?: boolean;
  disabled?: boolean;
  accessibilityLabel?: string;
}) {
  const ink = props.danger ? colors.danger : props.quiet ? colors.text : colors.onAccent;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.accessibilityLabel}
      accessibilityState={{ disabled: props.disabled }}
      disabled={props.disabled}
      onPress={props.onPress}
      style={({ pressed }) => [
        styles.button,
        { backgroundColor: props.quiet || props.danger ? colors.raised : colors.accent },
        (pressed || props.disabled) && styles.dimmed,
      ]}
    >
      <Text style={[styles.buttonLabel, { color: ink }]}>{props.label}</Text>
    </Pressable>
  );
}

export function Chip(props: { label: string; selected: boolean; onPress: () => void; role?: 'radio' | 'tab' | 'checkbox' }) {
  const role = props.role ?? 'radio';
  return (
    <Pressable
      accessibilityRole={role}
      accessibilityState={role === 'tab' ? { selected: props.selected } : { checked: props.selected }}
      onPress={props.onPress}
      style={[styles.chip, props.selected && styles.chipOn]}
    >
      <Text style={[styles.chipLabel, props.selected && { color: colors.onAccent }]}>{props.label}</Text>
    </Pressable>
  );
}

/** One choice among several, shown as a wrapping row of chips. */
export function Choice<T extends string>(props: {
  label: string;
  options: readonly { value: T; label: string }[];
  value: T | undefined;
  onChange: (value: T) => void;
}) {
  return (
    <View style={styles.field}>
      <Text style={text.muted}>{props.label}</Text>
      <View style={text.wrap} accessibilityRole="radiogroup" accessibilityLabel={props.label}>
        {props.options.map((option) => (
          <Chip
            key={option.value}
            label={option.label}
            selected={option.value === props.value}
            onPress={() => props.onChange(option.value)}
          />
        ))}
      </View>
    </View>
  );
}

export function Field({ label, ...input }: TextInputProps & { label: string }) {
  return (
    <View style={styles.field}>
      <Text style={text.muted}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        placeholderTextColor={colors.muted}
        {...input}
        style={[styles.input, input.style]}
      />
    </View>
  );
}

export function Amount(props: { value: Money; signed?: boolean; colored?: boolean; currency?: string }) {
  const { formatIn } = useMoney();
  return (
    <Text style={[text.amount, props.colored && { color: amountColor(props.value) }]}>{formatIn(props.value, props.currency, props.signed)}</Text>
  );
}

/** A tappable line with a title, a detail and an amount on the right. */
export function Row(props: {
  title: string;
  detail?: string;
  amount?: Money;
  /** Currency code of the amount; the budget currency when absent. */
  currency?: string;
  signed?: boolean;
  colored?: boolean;
  onPress?: () => void;
  accessibilityLabel?: string;
}) {
  const body = (
    <View style={text.spread}>
      <View style={text.fill}>
        <Text style={text.body}>{props.title}</Text>
        {props.detail !== undefined && props.detail !== '' && <Text style={text.muted}>{props.detail}</Text>}
      </View>
      {props.amount !== undefined && <Amount value={props.amount} currency={props.currency} signed={props.signed} colored={props.colored} />}
    </View>
  );
  if (props.onPress === undefined) return <View style={styles.row}>{body}</View>;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.accessibilityLabel}
      onPress={props.onPress}
      style={({ pressed }) => [styles.row, pressed && styles.dimmed]}
    >
      {body}
    </Pressable>
  );
}

export function MonthSwitcher({ month, onChange }: { month: MonthKey; onChange: (month: MonthKey) => void }) {
  return (
    <View style={text.spread}>
      <Button label="‹" quiet accessibilityLabel="Previous month" onPress={() => onChange(addMonths(month, -1))} />
      <Text style={text.title} accessibilityRole="header">
        {formatMonth(month)}
      </Text>
      <Button label="›" quiet accessibilityLabel="Next month" onPress={() => onChange(addMonths(month, 1))} />
    </View>
  );
}

/** A horizontal bar whose length is `value / max`. The label carries the information; the bar only illustrates it. */
export function Bar({ value, max, color = colors.accent }: { value: number; max: number; color?: string }) {
  const fraction = max > 0 ? Math.min(1, Math.max(0, value / max)) : 0;
  return (
    <View style={styles.track} importantForAccessibility="no-hide-descendants">
      <View style={[styles.trackFill, { width: `${fraction * 100}%`, backgroundColor: color }]} />
    </View>
  );
}

export function ErrorText({ children }: { children: string | null }) {
  if (children === null) return null;
  return (
    <Text style={text.error} accessibilityLiveRegion="polite">
      {children}
    </Text>
  );
}

export const text = StyleSheet.create({
  body: { color: colors.text, fontSize: 15 },
  title: { color: colors.text, fontSize: 17, fontWeight: '700', flexShrink: 1 },
  muted: { color: colors.muted, fontSize: 13 },
  error: { color: colors.danger, fontSize: 14 },
  amount: { color: colors.text, fontSize: 15, fontVariant: ['tabular-nums'] },
  big: { color: colors.text, fontSize: 28, fontWeight: '700' },
  spread: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  fill: { flex: 1, gap: 2 },
});

const styles = StyleSheet.create({
  screen: { flex: 1 },
  screenContent: { padding: 16, gap: 12, paddingBottom: 32 },
  card: { backgroundColor: colors.surface, borderRadius: 12, padding: 14, gap: 10 },
  heading: { color: colors.text, fontSize: 22, fontWeight: '700' },
  button: { minHeight: TOUCH, minWidth: TOUCH, borderRadius: 10, paddingHorizontal: 16, justifyContent: 'center', alignItems: 'center' },
  buttonLabel: { fontSize: 15, fontWeight: '700' },
  dimmed: { opacity: 0.55 },
  chip: {
    minHeight: TOUCH,
    paddingHorizontal: 14,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: colors.border,
    justifyContent: 'center',
  },
  chipOn: { backgroundColor: colors.accent, borderColor: colors.accent },
  chipLabel: { color: colors.text, fontSize: 14 },
  field: { gap: 6 },
  input: {
    minHeight: TOUCH,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.raised,
    color: colors.text,
    paddingHorizontal: 12,
    fontSize: 16,
  },
  row: { minHeight: TOUCH, justifyContent: 'center', paddingVertical: 6 },
  track: { height: 8, borderRadius: 4, backgroundColor: colors.raised, overflow: 'hidden' },
  trackFill: { height: 8, borderRadius: 4 },
});
