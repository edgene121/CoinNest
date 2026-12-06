import { useState } from 'react';
import { Text, View } from 'react-native';

import {
  addCategory,
  addGroup,
  categoryInUse,
  deleteCategory,
  deleteGroup,
  editCategory,
  setCategoryHidden,
} from '../../domain/ledger';
import { Category, GroupKind, Ledger } from '../../domain/model';
import { Button, Card, Choice, ErrorText, Field, Heading, Row, Screen, text } from '../components';
import { LedgerApi, newId } from '../useLedger';

interface Props {
  api: LedgerApi;
  ledger: Ledger;
  onDone: () => void;
}

const GROUP_KINDS = [
  { value: 'expense', label: 'Spending' },
  { value: 'income', label: 'Income' },
] as const;

export function CategoriesScreen({ api, ledger, onDone }: Props) {
  const [selected, setSelected] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [newGroup, setNewGroup] = useState('');
  const [newGroupKind, setNewGroupKind] = useState<GroupKind>('expense');
  const [adding, setAdding] = useState<Record<string, string>>({});

  const run = (rule: (data: Ledger) => Ledger) => {
    const failure = api.change(rule);
    setError(failure);
    return failure === null;
  };

  return (
    <Screen>
      <View style={text.spread}>
        <Heading>Categories</Heading>
        <Button label="Done" quiet onPress={onDone} />
      </View>
      <ErrorText>{error}</ErrorText>
      {ledger.groups.map((group) => {
        const categories = ledger.categories.filter((category) => category.groupId === group.id);
        return (
          <Card key={group.id}>
            <View style={text.spread}>
              <Text style={text.title}>{group.name}</Text>
              <Text style={text.muted}>{group.kind === 'income' ? 'Income' : 'Spending'}</Text>
            </View>
            {categories.map((category) =>
              selected === category.id ? (
                <CategoryDetail
                  key={category.id}
                  ledger={ledger}
                  category={category}
                  run={run}
                  onClose={() => setSelected(null)}
                />
              ) : (
                <Row
                  key={category.id}
                  title={category.name}
                  detail={category.hidden ? 'Hidden' : undefined}
                  accessibilityLabel={`Change ${category.name}`}
                  onPress={() => {
                    setError(null);
                    setSelected(category.id);
                  }}
                />
              ),
            )}
            <Field
              label={`New category in ${group.name}`}
              value={adding[group.id] ?? ''}
              onChangeText={(value) => setAdding({ ...adding, [group.id]: value })}
            />
            <View style={text.wrap}>
              <Button
                label="Add category"
                quiet
                onPress={() => {
                  if (run((data) => addCategory(data, { name: adding[group.id] ?? '', groupId: group.id }, newId('c')))) {
                    setAdding({ ...adding, [group.id]: '' });
                  }
                }}
              />
              {categories.length === 0 && <Button label="Delete group" danger onPress={() => run((data) => deleteGroup(data, group.id))} />}
            </View>
          </Card>
        );
      })}
      <Card>
        <Field label="New group name" value={newGroup} onChangeText={setNewGroup} />
        <Choice label="Group holds" options={GROUP_KINDS} value={newGroupKind} onChange={setNewGroupKind} />
        <Button
          label="Add group"
          quiet
          onPress={() => {
            if (run((data) => addGroup(data, newGroup, newGroupKind, newId('g')))) setNewGroup('');
          }}
        />
      </Card>
    </Screen>
  );
}

function CategoryDetail(props: {
  ledger: Ledger;
  category: Category;
  run: (rule: (data: Ledger) => Ledger) => boolean;
  onClose: () => void;
}) {
  const { ledger, category, run, onClose } = props;
  const [name, setName] = useState(category.name);
  const [groupId, setGroupId] = useState(category.groupId);
  const [mergeInto, setMergeInto] = useState<string | undefined>();
  const kind = ledger.groups.find((group) => group.id === category.groupId)?.kind;
  const sameSide = ledger.groups.filter((group) => group.kind === kind);
  const inUse = categoryInUse(ledger, category.id);
  const targets = ledger.categories
    .filter((item) => item.id !== category.id && sameSide.some((group) => group.id === item.groupId))
    .map((item) => ({ value: item.id, label: item.name }));

  return (
    <View style={{ gap: 10 }}>
      <Field label="Category name" value={name} onChangeText={setName} />
      <Choice label="Group" options={sameSide.map((group) => ({ value: group.id, label: group.name }))} value={groupId} onChange={setGroupId} />
      <View style={text.wrap}>
        <Button label="Save category" onPress={() => run((data) => editCategory(data, category.id, { name, groupId })) && onClose()} />
        <Button
          label={category.hidden ? 'Show in lists' : 'Hide'}
          quiet
          onPress={() => run((data) => setCategoryHidden(data, category.id, !category.hidden)) && onClose()}
        />
        <Button label="Cancel" quiet onPress={onClose} />
      </View>
      {inUse && <Choice label="Before deleting, move its history to" options={targets} value={mergeInto} onChange={setMergeInto} />}
      <Button
        label="Delete category"
        danger
        disabled={inUse && mergeInto === undefined}
        onPress={() => run((data) => deleteCategory(data, category.id, mergeInto)) && onClose()}
      />
    </View>
  );
}
