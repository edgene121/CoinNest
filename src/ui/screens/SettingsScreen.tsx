import { useState } from 'react';
import { Text, View } from 'react-native';

import { updateSettings } from '../../domain/ledger';
import { Ledger, OverspendRule } from '../../domain/model';
import { CURRENCIES } from '../../domain/money';
import { Button, Card, Choice, ErrorText, Heading, Screen, text } from '../components';
import { LedgerApi } from '../useLedger';

const OVERSPEND_OPTIONS: readonly { value: OverspendRule; label: string }[] = [
  { value: 'carry', label: 'Carry into the envelope' },
  { value: 'reset', label: 'Take from next month' },
];

export function SettingsScreen({ api, ledger, onDone }: { api: LedgerApi; ledger: Ledger; onDone: () => void }) {
  const [error, setError] = useState<string | null>(null);
  const change = (settings: Parameters<typeof updateSettings>[1]) => setError(api.change((data) => updateSettings(data, settings)));

  return (
    <Screen>
      <View style={text.spread}>
        <Heading>Settings</Heading>
        <Button label="Done" quiet onPress={onDone} />
      </View>
      <Card>
        <Choice
          label="Currency"
          options={CURRENCIES.map((currency) => ({ value: currency.code, label: `${currency.code} ${currency.symbol.trim()}` }))}
          value={ledger.settings.currency}
          onChange={(currency) => change({ currency })}
        />
        <Text style={text.muted}>
          Amounts are not converted. Once amounts exist, only currencies with the same number of decimals can be chosen.
        </Text>
        <ErrorText>{error}</ErrorText>
      </Card>
      <Card>
        <Choice
          label="When an envelope is overspent"
          options={OVERSPEND_OPTIONS}
          value={ledger.settings.overspend}
          onChange={(overspend) => change({ overspend })}
        />
        <Text style={text.muted}>
          Carrying keeps the envelope negative until you cover it. Taking from next month starts the envelope at zero and
          reduces next month’s money to assign. The choice applies to every month, past ones included.
        </Text>
      </Card>
      <Text style={text.muted}>Data is stored only on this device. CoinNest 0.1.0.</Text>
    </Screen>
  );
}
