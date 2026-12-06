import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';

import { Button, ErrorText, Field, Heading, Screen, text } from '../components';
import { AppLockApi } from '../useAppLock';

/** "30 seconds", "2 minutes", for how long until the next guess. */
export function describeWait(ms: number): string {
  const seconds = Math.ceil(ms / 1000);
  if (seconds < 60) return `${seconds} second${seconds === 1 ? '' : 's'}`;
  const minutes = Math.ceil(seconds / 60);
  return `${minutes} minute${minutes === 1 ? '' : 's'}`;
}

export function LockScreen({ lock, now = Date.now }: { lock: AppLockApi; now?: () => number }) {
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const blockedUntil = lock.state.status === 'locked' ? lock.state.lock.blockedUntil : undefined;
  const [clock, setClock] = useState(now());
  const waiting = blockedUntil !== undefined && clock < blockedUntil;

  // Count down while guesses are paused.
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => setClock(now()), 1000);
    return () => clearInterval(timer);
  }, [waiting, now]);

  function submit() {
    if (checking || pin === '') return;
    setChecking(true);
    // Hashing takes a moment; let "Checking…" show first.
    setTimeout(() => {
      void lock.unlock(pin).then((outcome) => {
        setChecking(false);
        setPin('');
        setClock(now());
        setError(outcome === null ? null : outcome.error);
      });
    }, 0);
  }

  return (
    <Screen>
      <Heading>CoinNest is locked</Heading>
      <Field
        label="PIN"
        value={pin}
        onChangeText={(value) => setPin(value.replace(/\D/g, '').slice(0, 8))}
        keyboardType="number-pad"
        secureTextEntry
        autoFocus
        onSubmitEditing={submit}
      />
      <ErrorText>{error}</ErrorText>
      {waiting && <Text style={text.muted} accessibilityLiveRegion="polite">Try again in {describeWait(blockedUntil - clock)}.</Text>}
      <View style={text.wrap}>
        <Button label={checking ? 'Checking…' : 'Unlock'} onPress={submit} disabled={checking || waiting || pin.length < 4} />
      </View>
      <Text style={text.muted}>Forgot the PIN? It cannot be recovered; reinstalling the app removes the PIN and the budget on this device, after which a backup can be restored.</Text>
    </Screen>
  );
}
