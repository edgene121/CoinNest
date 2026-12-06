import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

import { DayKey, localDayKey } from '../domain/date';
import { Ledger } from '../domain/model';
import { generateDue } from '../domain/recurring';
import { LedgerRepository, LoadResult } from '../storage/repository';

const REFRESH_MS = 30_000;

/** The current local day, kept up to date across midnight and app resumes. */
export function useToday(): { today: DayKey; refresh: () => DayKey } {
  const [today, setToday] = useState(() => localDayKey(new Date()));
  const refresh = useCallback(() => {
    const now = localDayKey(new Date());
    setToday(now);
    return now;
  }, []);
  useEffect(() => {
    const timer = setInterval(refresh, REFRESH_MS);
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') refresh();
    });
    return () => {
      clearInterval(timer);
      subscription.remove();
    };
  }, [refresh]);
  return { today, refresh };
}

export type LedgerState = { status: 'loading' } | LoadResult;

let idCounter = 0;
export function newId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${(idCounter++).toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

/**
 * Connects the pure ledger rules to the clock, React state and storage. Recurring
 * transactions that have come due are created on load and whenever the day changes.
 */
export function useLedger(repository: LedgerRepository) {
  const { today, refresh } = useToday();
  const [state, setState] = useState<LedgerState>({ status: 'loading' });
  const [saveFailed, setSaveFailed] = useState(false);
  // The ref is the source of truth for changes, so two taps landing before a
  // re-render build on each other instead of overwriting.
  const latest = useRef<Ledger | null>(null);

  const persist = useCallback(
    (data: Ledger) => {
      repository.save(data).then(
        () => setSaveFailed(false),
        () => setSaveFailed(true),
      );
    },
    [repository],
  );

  const show = useCallback((result: LedgerState) => {
    latest.current = result.status === 'ready' ? result.data : null;
    setState(result);
  }, []);

  const load = useCallback(async () => {
    show({ status: 'loading' });
    show(await repository.load());
  }, [repository, show]);

  useEffect(() => {
    void load();
  }, [load]);

  const ready = state.status === 'ready';
  useEffect(() => {
    if (!ready || latest.current === null) return;
    const result = generateDue(latest.current, today);
    if (result.ledger !== latest.current) {
      show({ status: 'ready', data: result.ledger });
      persist(result.ledger);
    }
  }, [ready, today, show, persist]);

  /**
   * Applies a rule to the current ledger. Returns an error message instead of
   * throwing when the rule refuses, so screens can show it.
   */
  function change(rule: (data: Ledger, now: DayKey) => Ledger): string | null {
    const before = latest.current;
    if (before === null) return 'The ledger is not loaded.';
    let after: Ledger;
    try {
      const now = refresh();
      // A new or edited rule, or a reopened account, can make transactions due right away.
      after = generateDue(rule(before, now), now).ledger;
    } catch (cause) {
      return cause instanceof Error ? cause.message : String(cause);
    }
    if (after !== before) {
      show({ status: 'ready', data: after });
      persist(after);
    }
    return null;
  }

  return {
    state,
    today,
    saveFailed,
    change,
    retryLoad: load,
    retrySave() {
      if (latest.current !== null) persist(latest.current);
    },
    /** Replaces the ledger with a restored backup; returns an error message or null. */
    async restore(data: Ledger): Promise<string | null> {
      try {
        const restored = generateDue(data, refresh()).ledger;
        await repository.restore(restored);
        show({ status: 'ready', data: restored });
        setSaveFailed(false);
        return null;
      } catch (cause) {
        return `The backup could not be saved: ${cause instanceof Error ? cause.message : String(cause)}`;
      }
    },
    async startOver(damagedRaw: string) {
      try {
        show({ status: 'ready', data: await repository.reset(damagedRaw) });
      } catch (cause) {
        show({ status: 'unavailable', error: String(cause) });
      }
    },
  };
}

export type LedgerApi = ReturnType<typeof useLedger>;
