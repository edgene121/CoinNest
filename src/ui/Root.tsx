import { StatusBar } from 'expo-status-bar';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { CURRENCIES, findCurrency } from '../domain/money';
import { LedgerRepository } from '../storage/repository';
import { Button, Card, Heading, Screen, text } from './components';
import { Shell } from './Shell';
import { CurrencyProvider, colors } from './theme';
import { useLedger } from './useLedger';

export function Root({ repository }: { repository: LedgerRepository }) {
  const api = useLedger(repository);
  const { state } = api;

  return (
    <SafeAreaView style={styles.root}>
      <StatusBar style="light" />
      {state.status === 'loading' ? (
        <ActivityIndicator style={styles.root} color={colors.accent} size="large" accessibilityLabel="Loading your budget" />
      ) : state.status === 'ready' ? (
        <CurrencyProvider value={findCurrency(state.data.settings.currency) ?? CURRENCIES[0]}>
          <Shell api={api} ledger={state.data} />
        </CurrencyProvider>
      ) : (
        <Screen>
          <Heading>Your budget could not be opened</Heading>
          <Card>
            <Text style={text.body}>
              {state.status === 'damaged'
                ? 'The saved data is damaged. Starting over keeps a copy of it on this device.'
                : 'The device storage could not be read. Nothing has been changed.'}
            </Text>
            <Text style={text.muted}>{state.error}</Text>
          </Card>
          <View style={text.wrap}>
            <Button label="Try again" quiet onPress={() => void api.retryLoad()} />
            {state.status === 'damaged' && (
              <Button label="Start over" danger onPress={() => void api.startOver(state.raw)} />
            )}
          </View>
        </Screen>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
});
