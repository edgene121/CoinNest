import { useState } from 'react';
import { Alert, Share, Text, View } from 'react-native';

import { updateSettings } from '../../domain/ledger';
import { Ledger, OverspendRule } from '../../domain/model';
import { CURRENCIES } from '../../domain/money';
import { AUTO_LOCK_SECONDS, describeAutoLock, pinError } from '../../domain/security/lock';
import { ReadBackup, backupFileName, createBackup, readBackup } from '../../storage/backup';
import { Button, Card, Choice, ErrorText, Field, Heading, Screen, text } from '../components';
import { AppLockApi } from '../useAppLock';
import { LedgerApi } from '../useLedger';

const OVERSPEND_OPTIONS: readonly { value: OverspendRule; label: string }[] = [
  { value: 'carry', label: 'Carry into the envelope' },
  { value: 'reset', label: 'Take from next month' },
];

interface Props {
  api: LedgerApi;
  ledger: Ledger;
  lock: AppLockApi;
  onDone: () => void;
}

export function SettingsScreen({ api, ledger, lock, onDone }: Props) {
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
      <AppLockCard lock={lock} />
      <BackupCard api={api} ledger={ledger} />
      <Text style={text.muted}>Data is stored only on this device. CoinNest 0.2.0.</Text>
    </Screen>
  );
}

const AUTO_LOCK_OPTIONS = AUTO_LOCK_SECONDS.map((seconds) => ({ value: String(seconds), label: describeAutoLock(seconds) }));

/** Turning the PIN on or off, changing it, and when the app locks again. */
function AppLockCard({ lock }: { lock: AppLockApi }) {
  const [current, setCurrent] = useState('');
  const [pin, setPin] = useState('');
  const [repeat, setRepeat] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const on = lock.state.status === 'open';
  const digits = (value: string) => value.replace(/\D/g, '').slice(0, 8);

  async function run(action: () => Promise<void>, done: string) {
    try {
      await action();
      setCurrent('');
      setPin('');
      setRepeat('');
      setError(null);
      setMessage(done);
    } catch (cause) {
      setMessage(null);
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  }

  /** Checks the new PIN fields before anything is hashed. */
  function newPinError(): string | null {
    return pinError(pin) ?? (pin !== repeat ? 'The two PINs do not match.' : null);
  }

  const pinField = (label: string, value: string, set: (value: string) => void) => (
    <Field label={label} value={value} onChangeText={(typed) => set(digits(typed))} keyboardType="number-pad" secureTextEntry />
  );

  return (
    <Card>
      <Text style={text.muted}>App lock</Text>
      {lock.state.status === 'off' && lock.state.damaged && (
        <Text style={text.error}>The saved PIN could not be read, so the app opened without it. Set a new PIN.</Text>
      )}
      <Text style={text.body}>
        {on
          ? 'A PIN is needed to open CoinNest.'
          : 'Ask for a PIN when CoinNest opens. The PIN keeps others out of the app; it does not encrypt your data.'}
      </Text>
      {lock.state.status === 'open' && (
        <Choice
          label="Lock again when away"
          options={AUTO_LOCK_OPTIONS}
          value={String(lock.state.lock.autoLockSeconds)}
          onChange={(value) => void run(() => lock.setAutoLock(Number(value)), 'Saved.')}
        />
      )}
      {on && pinField('Current PIN', current, setCurrent)}
      {pinField(on ? 'New PIN' : 'PIN (4 to 8 digits)', pin, setPin)}
      {pinField(on ? 'Repeat new PIN' : 'Repeat PIN', repeat, setRepeat)}
      <ErrorText>{error}</ErrorText>
      {message !== null && (
        <Text style={text.muted} accessibilityLiveRegion="polite">
          {message}
        </Text>
      )}
      <View style={text.wrap}>
        {on ? (
          <>
            <Button
              label="Change PIN"
              quiet
              onPress={() => {
                const problem = newPinError();
                if (problem !== null) return setError(problem);
                void run(() => lock.change(current, pin), 'The PIN was changed.');
              }}
            />
            <Button label="Turn off" danger onPress={() => void run(() => lock.disable(current), 'The app lock is off.')} />
            <Button label="Lock now" quiet onPress={lock.lockNow} />
          </>
        ) : (
          <Button
            label="Turn on app lock"
            quiet
            onPress={() => {
              const problem = newPinError();
              if (problem !== null) return setError(problem);
              void run(() => lock.enable(pin), 'The app lock is on.');
            }}
          />
        )}
      </View>
    </Card>
  );
}

/** Sharing a backup file, and restoring one pasted back in. */
function BackupCard({ api, ledger }: { api: LedgerApi; ledger: Ledger }) {
  const [pasted, setPasted] = useState('');
  const [checked, setChecked] = useState<ReadBackup | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  async function share() {
    const now = new Date();
    try {
      await Share.share({ title: backupFileName(now), message: createBackup(ledger, now) });
      setMessage(null);
    } catch (cause) {
      setMessage(`Could not share the backup: ${cause instanceof Error ? cause.message : String(cause)}`);
    }
  }

  function restore(result: Extract<ReadBackup, { ok: true }>) {
    Alert.alert('Replace your budget?', 'Everything in CoinNest now is replaced by the backup. The current data is kept on this device as a copy.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Replace',
        style: 'destructive',
        onPress: () => {
          void api.restore(result.ledger).then((error) => {
            setMessage(error ?? 'The backup was restored.');
            if (error === null) {
              setPasted('');
              setChecked(null);
            }
          });
        },
      },
    ]);
  }

  return (
    <Card>
      <Text style={text.muted}>Backup</Text>
      <Text style={text.body}>
        A backup is one file with everything in CoinNest except the PIN. Share it to Drive, mail or another app to keep it safe.
      </Text>
      <Button label="Share a backup" quiet onPress={() => void share()} />
      <Field
        label="Restore: paste the backup's contents"
        value={pasted}
        onChangeText={(value) => {
          setPasted(value);
          setChecked(null);
        }}
        multiline
        autoCapitalize="none"
        autoCorrect={false}
      />
      <Button label="Check backup" quiet disabled={pasted.trim() === ''} onPress={() => setChecked(readBackup(pasted))} />
      {checked !== null && !checked.ok && <ErrorText>{checked.error}</ErrorText>}
      {checked !== null && checked.ok && (
        <View style={{ gap: 6 }}>
          <Text style={text.body}>
            {[
              checked.createdAt !== undefined ? `Made ${checked.createdAt.slice(0, 10)}` : 'A saved budget',
              `${checked.summary.accounts} accounts`,
              `${checked.summary.transactions} transactions`,
              checked.summary.first !== undefined ? `${checked.summary.first} to ${checked.summary.last}` : '',
            ]
              .filter((part) => part !== '')
              .join(' · ')}
          </Text>
          {checked.saveVersion < 2 && <Text style={text.muted}>Made by an older version; it is upgraded when restored.</Text>}
          <Button label="Restore this backup" danger onPress={() => restore(checked)} />
        </View>
      )}
      {message !== null && (
        <Text style={text.muted} accessibilityLiveRegion="polite">
          {message}
        </Text>
      )}
    </Card>
  );
}
