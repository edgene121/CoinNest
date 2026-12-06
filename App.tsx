import AsyncStorage from '@react-native-async-storage/async-storage';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import { createLockStore } from './src/storage/lockStore';
import { createLedgerRepository } from './src/storage/repository';
import { Root } from './src/ui/Root';

const repository = createLedgerRepository(AsyncStorage);
const lockStore = createLockStore(AsyncStorage);

export default function App() {
  return (
    <SafeAreaProvider>
      <Root repository={repository} lockStore={lockStore} />
    </SafeAreaProvider>
  );
}
