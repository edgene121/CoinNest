import AsyncStorage from '@react-native-async-storage/async-storage';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { createLedgerRepository } from './src/storage/repository';
import { Root } from './src/ui/Root';

const repository = createLedgerRepository(AsyncStorage);

export default function App() {
  return (
    <SafeAreaProvider>
      <Root repository={repository} />
    </SafeAreaProvider>
  );
}
