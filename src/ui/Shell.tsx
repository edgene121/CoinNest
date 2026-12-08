/** The main app: tabs, and the editors opened over them. */
import { useEffect, useState } from 'react';
import { BackHandler, Pressable, StyleSheet, Text, View } from 'react-native';

import { MonthKey, monthOf } from '../domain/date';
import { Ledger } from '../domain/model';
import { TransactionFilter } from '../domain/transactions';
import { Button, text } from './components';
import { AccountEditor } from './screens/AccountEditor';
import { AccountsScreen } from './screens/AccountsScreen';
import { BillsScreen } from './screens/BillsScreen';
import { BudgetScreen } from './screens/BudgetScreen';
import { CategoriesScreen } from './screens/CategoriesScreen';
import { CategoryTrendScreen } from './screens/CategoryTrendScreen';
import { DebtEditor } from './screens/DebtEditor';
import { DebtsScreen } from './screens/DebtsScreen';
import { ExportScreen } from './screens/ExportScreen';
import { ForecastScreen } from './screens/ForecastScreen';
import { GoalEditor } from './screens/GoalEditor';
import { GoalPlanScreen } from './screens/GoalPlanScreen';
import { HealthScreen } from './screens/HealthScreen';
import { HoldingEditor } from './screens/HoldingEditor';
import { HoldingScreen } from './screens/HoldingScreen';
import { IndependenceScreen } from './screens/IndependenceScreen';
import { ImportScreen } from './screens/ImportScreen';
import { InvestmentsScreen } from './screens/InvestmentsScreen';
import { InsightsScreen } from './screens/InsightsScreen';
import { LoanScreen } from './screens/LoanScreen';
import { PayeesScreen } from './screens/PayeesScreen';
import { PlanScreen } from './screens/PlanScreen';
import { PlannedEditor } from './screens/PlannedEditor';
import { QuickAssignScreen } from './screens/QuickAssignScreen';
import { RatesScreen } from './screens/RatesScreen';
import { ReconcileScreen } from './screens/ReconcileScreen';
import { RecurringEditor } from './screens/RecurringEditor';
import { ReportsScreen } from './screens/ReportsScreen';
import { RulesScreen } from './screens/RulesScreen';
import { ReviewScreen } from './screens/ReviewScreen';
import { SettingsScreen } from './screens/SettingsScreen';
import { SpendingCalendarScreen } from './screens/SpendingCalendarScreen';
import { SharedEntryEditor } from './screens/SharedEntryEditor';
import { SharedScreen } from './screens/SharedScreen';
import { TagsScreen } from './screens/TagsScreen';
import { TargetEditor } from './screens/TargetEditor';
import { TransactionEditor } from './screens/TransactionEditor';
import { TransactionsScreen } from './screens/TransactionsScreen';
import { TOUCH, colors } from './theme';
import { AppLockApi } from './useAppLock';
import { LedgerApi } from './useLedger';

const TABS = [
  { id: 'budget', label: 'Budget' },
  { id: 'activity', label: 'Activity' },
  { id: 'accounts', label: 'Accounts' },
  { id: 'reports', label: 'Reports' },
  { id: 'plan', label: 'Plan' },
] as const;

type Tab = (typeof TABS)[number]['id'];

export type Overlay =
  | { name: 'transaction'; id?: string; preset?: { accountId?: string; categoryId?: string } }
  | { name: 'account'; id?: string }
  | { name: 'goal'; id?: string }
  | { name: 'recurring'; id?: string }
  | { name: 'categories' }
  | { name: 'import' }
  | { name: 'debts' }
  | { name: 'rates' }
  | { name: 'debt'; id?: string }
  | { name: 'loan'; id: string }
  | { name: 'rules' }
  | { name: 'reconcile'; accountId?: string }
  | { name: 'tags' }
  | { name: 'forecast' }
  | { name: 'insights' }
  | { name: 'export' }
  | { name: 'planned'; id?: string }
  | { name: 'target'; categoryId: string }
  | { name: 'trend'; categoryId: string }
  | { name: 'quick-assign' }
  | { name: 'bills' }
  | { name: 'review' }
  | { name: 'daily' }
  | { name: 'health' }
  | { name: 'independence' }
  | { name: 'payees' }
  | { name: 'goal-plan'; id: string }
  | { name: 'investments' }
  | { name: 'holding'; id: string }
  | { name: 'holding-edit'; id?: string }
  | { name: 'shared' }
  | { name: 'shared-entry'; id?: string; group?: string }
  | { name: 'settings' };

export type Open = (overlay: Overlay) => void;

export function Shell({ api, ledger, lock }: { api: LedgerApi; ledger: Ledger; lock: AppLockApi }) {
  const [tab, setTab] = useState<Tab>('budget');
  const [overlays, setOverlays] = useState<Overlay[]>([]);
  const [month, setMonth] = useState<MonthKey>(monthOf(api.today));
  const [filter, setFilter] = useState<TransactionFilter>({});
  const overlay = overlays[overlays.length - 1];

  const open: Open = (next) => setOverlays((stack) => [...stack, next]);
  const close = () => setOverlays((stack) => stack.slice(0, -1));
  /** Shows the activity tab narrowed to one account or category. */
  const showActivity = (next: TransactionFilter) => {
    setFilter(next);
    setTab('activity');
  };

  useEffect(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (overlays.length > 0) close();
      else if (tab !== 'budget') setTab('budget');
      else return false;
      return true;
    });
    return () => subscription.remove();
  }, [overlays, tab]);

  function renderOverlay(current: Overlay) {
    const common = { api, ledger, onDone: close };
    switch (current.name) {
      case 'transaction':
        return <TransactionEditor {...common} id={current.id} preset={current.preset} />;
      case 'account':
        return <AccountEditor {...common} id={current.id} />;
      case 'goal':
        return <GoalEditor {...common} id={current.id} />;
      case 'recurring':
        return <RecurringEditor {...common} id={current.id} />;
      case 'categories':
        return <CategoriesScreen {...common} />;
      case 'settings':
        return <SettingsScreen {...common} lock={lock} />;
      case 'import':
        return <ImportScreen {...common} />;
      case 'rules':
        return <RulesScreen {...common} />;
      case 'rates':
        return <RatesScreen {...common} />;
      case 'debts':
        return <DebtsScreen ledger={ledger} today={api.today} open={open} onDone={close} />;
      case 'debt':
        return <DebtEditor {...common} id={current.id} />;
      case 'insights':
        return (
          <InsightsScreen
            {...common}
            month={month}
            onMonth={setMonth}
            open={open}
            showActivity={(next) => {
              setOverlays([]);
              showActivity(next);
            }}
          />
        );
      case 'export':
        return <ExportScreen {...common} month={month} onMonth={setMonth} />;
      case 'forecast':
        return <ForecastScreen {...common} open={open} />;
      case 'target':
        return <TargetEditor {...common} categoryId={current.categoryId} />;
      case 'trend':
        return <CategoryTrendScreen {...common} categoryId={current.categoryId} month={month} />;
      case 'goal-plan':
        return <GoalPlanScreen ledger={ledger} id={current.id} today={api.today} onDone={close} />;
      case 'payees':
        return (
          <PayeesScreen
            {...common}
            showActivity={(next) => {
              setOverlays([]);
              showActivity(next);
            }}
          />
        );
      case 'daily':
        return <SpendingCalendarScreen ledger={ledger} month={month} onMonth={setMonth} today={api.today} onDone={close} />;
      case 'health':
        return <HealthScreen ledger={ledger} today={api.today} onDone={close} />;
      case 'independence':
        return <IndependenceScreen ledger={ledger} today={api.today} onDone={close} />;
      case 'review':
        return <ReviewScreen ledger={ledger} today={api.today} onDone={close} />;
      case 'bills':
        return <BillsScreen ledger={ledger} today={api.today} onDone={close} />;
      case 'investments':
        return <InvestmentsScreen ledger={ledger} today={api.today} open={open} onDone={close} />;
      case 'holding':
        return <HoldingScreen {...common} id={current.id} open={open} />;
      case 'holding-edit':
        return <HoldingEditor {...common} id={current.id} onDeleted={() => setOverlays((stack) => stack.slice(0, -2))} />;
      case 'shared':
        return <SharedScreen {...common} open={open} />;
      case 'shared-entry':
        return <SharedEntryEditor {...common} id={current.id} group={current.group} />;
      case 'quick-assign':
        return <QuickAssignScreen {...common} month={month} />;
      case 'planned':
        return <PlannedEditor {...common} id={current.id} />;
      case 'reconcile':
        return <ReconcileScreen {...common} accountId={current.accountId} />;
      case 'tags':
        return (
          <TagsScreen
            {...common}
            showActivity={(next) => {
              setOverlays([]);
              showActivity(next);
            }}
          />
        );
      case 'loan':
        return <LoanScreen ledger={ledger} id={current.id} today={api.today} onDone={close} />;
    }
  }

  function renderTab() {
    switch (tab) {
      case 'budget':
        return <BudgetScreen api={api} ledger={ledger} month={month} onMonth={setMonth} open={open} showActivity={showActivity} />;
      case 'activity':
        return <TransactionsScreen ledger={ledger} filter={filter} onFilter={setFilter} open={open} />;
      case 'accounts':
        return <AccountsScreen ledger={ledger} today={api.today} open={open} showActivity={showActivity} />;
      case 'reports':
        return <ReportsScreen ledger={ledger} month={month} onMonth={setMonth} showActivity={showActivity} open={open} />;
      case 'plan':
        return <PlanScreen ledger={ledger} today={api.today} open={open} />;
    }
  }

  return (
    <View style={styles.root}>
      {api.saveFailed && (
        <View style={styles.banner} accessibilityLiveRegion="assertive">
          <Text style={[text.body, text.fill]}>The last change could not be saved.</Text>
          <Button label="Retry" quiet onPress={api.retrySave} />
        </View>
      )}
      <View style={styles.body}>{overlay === undefined ? renderTab() : renderOverlay(overlay)}</View>
      {overlay === undefined && (
        <View style={styles.tabs} accessibilityRole="tablist">
          {TABS.map((item) => (
            <Pressable
              key={item.id}
              accessibilityRole="tab"
              accessibilityState={{ selected: tab === item.id }}
              onPress={() => setTab(item.id)}
              style={styles.tab}
            >
              <Text style={[styles.tabLabel, tab === item.id && styles.tabOn]}>{item.label}</Text>
            </Pressable>
          ))}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  body: { flex: 1 },
  banner: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 10, backgroundColor: colors.raised },
  tabs: { flexDirection: 'row', borderTopWidth: 1, borderTopColor: colors.border, backgroundColor: colors.surface },
  tab: { flex: 1, minHeight: TOUCH + 8, justifyContent: 'center', alignItems: 'center' },
  tabLabel: { color: colors.muted, fontSize: 13, fontWeight: '600' },
  tabOn: { color: colors.accent },
});
