/**
 * The app lock's state: whether a PIN is set, whether it is needed right now,
 * and relocking when the app comes back after being away long enough.
 * Every guess is saved, so closing the app does not reset the wait.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

import { PinLock, attemptUnlock, changePin, checkPin, createLock, needsUnlock, randomSalt, setAutoLock } from '../domain/security/lock';
import { LockStore } from '../storage/lockStore';

export type LockState =
  | { status: 'loading' }
  /** No PIN. `damaged` says a stored lock could not be read and was ignored. */
  | { status: 'off'; damaged: boolean }
  | { status: 'locked'; lock: PinLock }
  | { status: 'open'; lock: PinLock };

export function useAppLock(store: LockStore, now: () => number = Date.now) {
  const [state, setState] = useState<LockState>({ status: 'loading' });
  const awaySince = useRef<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    store.load().then(
      ({ lock, damaged }) => {
        if (!cancelled) setState(lock === null ? { status: 'off', damaged } : { status: 'locked', lock });
      },
      () => {
        if (!cancelled) setState({ status: 'off', damaged: true });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [store]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (next) => {
      if (next !== 'active') {
        awaySince.current ??= now();
        return;
      }
      const since = awaySince.current;
      awaySince.current = null;
      setState((current) => (current.status === 'open' && since !== null && needsUnlock(current.lock, now() - since) ? { status: 'locked', lock: current.lock } : current));
    });
    return () => subscription.remove();
  }, [now]);

  const keep = useCallback(
    async (lock: PinLock | null, next: LockState) => {
      await store.save(lock);
      setState(next);
    },
    [store],
  );

  return {
    state,
    /** Checks a PIN; returns null when unlocked, else why not and when to try again. */
    async unlock(pin: string): Promise<{ error: string; retryAt?: number } | null> {
      if (state.status !== 'locked') return null;
      const outcome = attemptUnlock(state.lock, pin, now());
      if (outcome.result === 'unlocked') {
        await keep(outcome.lock, { status: 'open', lock: outcome.lock });
        return null;
      }
      if (outcome.result === 'blocked') return { error: 'Too many wrong PINs.', retryAt: outcome.retryAt };
      await keep(outcome.lock, { status: 'locked', lock: outcome.lock });
      return { error: 'That PIN is not right.', ...(outcome.retryAt !== undefined ? { retryAt: outcome.retryAt } : {}) };
    },
    async enable(pin: string, autoLockSeconds?: number) {
      const lock = createLock(pin, randomSalt(), undefined, autoLockSeconds);
      await keep(lock, { status: 'open', lock });
    },
    async change(current: string, next: string) {
      if (state.status !== 'open') throw new Error('Unlock first.');
      const lock = changePin(state.lock, current, next, randomSalt());
      await keep(lock, { status: 'open', lock });
    },
    async disable(current: string) {
      if (state.status !== 'open') throw new Error('Unlock first.');
      if (!checkPin(state.lock, current)) throw new Error('The current PIN is not right.');
      await keep(null, { status: 'off', damaged: false });
    },
    async setAutoLock(seconds: number) {
      if (state.status !== 'open') return;
      const lock = setAutoLock(state.lock, seconds);
      await keep(lock, { status: 'open', lock });
    },
    lockNow() {
      if (state.status === 'open') setState({ status: 'locked', lock: state.lock });
    },
  };
}

export type AppLockApi = ReturnType<typeof useAppLock>;
