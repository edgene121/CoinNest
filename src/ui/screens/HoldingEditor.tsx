/** Adds or edits a holding: name, symbol, kind of asset and target weight. */
import { useState } from 'react';
import { View } from 'react-native';

import { ASSET_CLASSES, HoldingDraft, addHolding, deleteHolding, editHolding, parseTargetPercent } from '../../domain/investments/holdings';
import { AssetClass, Ledger } from '../../domain/model';
import { Button, Choice, ErrorText, Field, Heading, Screen, text } from '../components';
import { LedgerApi, newId } from '../useLedger';

interface Props {
  api: LedgerApi;
  ledger: Ledger;
  id?: string;
  /** Called after a delete, which also leaves the holding's own screen. */
  onDeleted?: () => void;
  onDone: () => void;
}

export function HoldingEditor({ api, ledger, id, onDeleted, onDone }: Props) {
  const existing = ledger.holdings.find((holding) => holding.id === id);
  const [name, setName] = useState(existing?.name ?? '');
  const [symbol, setSymbol] = useState(existing?.symbol ?? '');
  const [assetClass, setAssetClass] = useState<AssetClass>(existing?.assetClass ?? 'funds');
  const [target, setTarget] = useState(existing?.targetBps === undefined ? '' : String(existing.targetBps / 100));
  const [error, setError] = useState<string | null>(null);

  function save() {
    const draft: HoldingDraft = { name, symbol, assetClass };
    if (target.trim() !== '') {
      const bps = parseTargetPercent(target);
      if (bps === null) return setError('Enter the target as a percentage, such as 60.');
      draft.targetBps = bps;
    }
    const failure = api.change((data) => (existing === undefined ? addHolding(data, draft, newId('h')) : editHolding(data, existing.id, draft)));
    if (failure !== null) return setError(failure);
    onDone();
  }

  return (
    <Screen>
      <Heading>{existing === undefined ? 'New holding' : 'Edit holding'}</Heading>
      <Field label="Holding name" value={name} onChangeText={setName} placeholder="World index fund" />
      <Field label="Symbol (optional)" value={symbol} onChangeText={setSymbol} autoCapitalize="characters" />
      <Choice label="Kind of asset" options={ASSET_CLASSES} value={assetClass} onChange={setAssetClass} />
      <Field label="Target share of portfolio (%, optional)" value={target} onChangeText={setTarget} keyboardType="decimal-pad" />
      <ErrorText>{error}</ErrorText>
      <View style={text.wrap}>
        <Button label="Save holding" onPress={save} />
        <Button label="Cancel" quiet onPress={onDone} />
        {existing !== undefined && (
          <Button
            label="Delete holding"
            danger
            onPress={() => {
              api.change((data) => deleteHolding(data, existing.id));
              (onDeleted ?? onDone)();
            }}
          />
        )}
      </View>
    </Screen>
  );
}
