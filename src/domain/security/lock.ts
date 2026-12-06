/**
 * The app lock: a 4 to 8 digit PIN kept only as a salted PBKDF2 hash, with a
 * growing wait after repeated wrong guesses and relocking after the app has
 * been in the background for a while.
 *
 * The lock keeps someone holding the unlocked phone out of the app. It does not
 * encrypt the budget, and a short PIN hash can be brute-forced by anyone who
 * can read the app's storage.
 */
import { equalBytes, fromHex, pbkdf2Sha256, toHex, utf8 } from './sha256';

export const PIN_ITERATIONS = 20_000;
export const SALT_BYTES = 16;
/** Wrong guesses allowed before waiting starts. */
export const FREE_ATTEMPTS = 5;
export const FIRST_WAIT_MS = 30_000;
export const MAX_WAIT_MS = 60 * 60 * 1000;
export const AUTO_LOCK_SECONDS = [0, 60, 300, 900] as const;

export interface PinLock {
  version: 1;
  /** Hex. */
  salt: string;
  iterations: number;
  /** PBKDF2-HMAC-SHA-256 of the PIN, hex. */
  hash: string;
  /** Wrong guesses since the last successful unlock. */
  failures: number;
  /** Milliseconds since 1970 before which no guess is checked. */
  blockedUntil?: number;
  /** Lock again once the app has been in the background this long; 0 locks every time. */
  autoLockSeconds: number;
}

export function pinError(pin: string): string | null {
  if (!/^\d{4,8}$/.test(pin)) return 'Use 4 to 8 digits.';
  if (/^(\d)\1+$/.test(pin)) return 'Avoid repeating one digit.';
  const steps = new Set([...pin.slice(1)].map((digit, index) => (Number(digit) - Number(pin[index]) + 10) % 10));
  if (steps.size === 1 && (steps.has(1) || steps.has(9))) return 'Avoid digits in a row such as 1234.';
  return null;
}

function hashPin(pin: string, salt: Uint8Array, iterations: number): string {
  return toHex(pbkdf2Sha256(utf8(pin), salt, iterations, 32));
}

export function createLock(pin: string, salt: Uint8Array, iterations = PIN_ITERATIONS, autoLockSeconds = 60): PinLock {
  const error = pinError(pin);
  if (error !== null) throw new Error(error);
  if (salt.length < 8) throw new Error('The salt is too short.');
  return { version: 1, salt: toHex(salt), iterations, hash: hashPin(pin, salt, iterations), failures: 0, autoLockSeconds };
}

export function checkPin(lock: PinLock, pin: string): boolean {
  const salt = fromHex(lock.salt);
  const expected = fromHex(lock.hash);
  if (salt === null || expected === null) return false;
  const actual = fromHex(hashPin(pin, salt, lock.iterations))!;
  return equalBytes(actual, expected);
}

/** How long to wait after this many wrong guesses: nothing at first, then 30 seconds doubling up to an hour. */
export function waitAfter(failures: number): number {
  if (failures < FREE_ATTEMPTS) return 0;
  return Math.min(MAX_WAIT_MS, FIRST_WAIT_MS * 2 ** (failures - FREE_ATTEMPTS));
}

export type UnlockResult =
  | { result: 'unlocked'; lock: PinLock }
  | { result: 'wrong'; lock: PinLock; retryAt?: number }
  | { result: 'blocked'; lock: PinLock; retryAt: number };

export function attemptUnlock(lock: PinLock, pin: string, now: number): UnlockResult {
  if (lock.blockedUntil !== undefined && now < lock.blockedUntil) return { result: 'blocked', lock, retryAt: lock.blockedUntil };
  const { blockedUntil: _old, ...rest } = lock;
  if (checkPin(lock, pin)) return { result: 'unlocked', lock: { ...rest, failures: 0 } };
  const failures = lock.failures + 1;
  const wait = waitAfter(failures);
  if (wait === 0) return { result: 'wrong', lock: { ...rest, failures } };
  return { result: 'wrong', lock: { ...rest, failures, blockedUntil: now + wait }, retryAt: now + wait };
}

/** Replaces the PIN after checking the current one; the new hash gets a fresh salt. */
export function changePin(lock: PinLock, current: string, next: string, salt: Uint8Array): PinLock {
  if (!checkPin(lock, current)) throw new Error('The current PIN is not right.');
  return createLock(next, salt, lock.iterations, lock.autoLockSeconds);
}

export function setAutoLock(lock: PinLock, seconds: number): PinLock {
  if (!AUTO_LOCK_SECONDS.includes(seconds as (typeof AUTO_LOCK_SECONDS)[number])) throw new Error('Choose one of the offered times.');
  return { ...lock, autoLockSeconds: seconds };
}

/** Whether coming back after `awayMs` in the background needs the PIN again. */
export function needsUnlock(lock: PinLock, awayMs: number): boolean {
  return awayMs >= lock.autoLockSeconds * 1000;
}

export function describeAutoLock(seconds: number): string {
  if (seconds === 0) return 'Every time';
  return seconds < 3600 && seconds % 60 === 0 ? `After ${seconds / 60} minute${seconds === 60 ? '' : 's'}` : `After ${seconds} seconds`;
}

/** Reads a stored lock, or null when it is not a valid one. */
export function parseLock(value: unknown): PinLock | null {
  if (typeof value !== 'object' || value === null) return null;
  const { version, salt, iterations, hash, failures, blockedUntil, autoLockSeconds } = value as Record<string, unknown>;
  if (version !== 1 || typeof salt !== 'string' || fromHex(salt) === null || salt.length < 16) return null;
  if (typeof hash !== 'string' || hash.length !== 64 || fromHex(hash) === null) return null;
  if (typeof iterations !== 'number' || !Number.isInteger(iterations) || iterations < 1000 || iterations > 10_000_000) return null;
  if (typeof failures !== 'number' || !Number.isInteger(failures) || failures < 0) return null;
  if (blockedUntil !== undefined && (typeof blockedUntil !== 'number' || !Number.isFinite(blockedUntil))) return null;
  if (typeof autoLockSeconds !== 'number' || !AUTO_LOCK_SECONDS.includes(autoLockSeconds as (typeof AUTO_LOCK_SECONDS)[number])) return null;
  const lock: PinLock = { version, salt, iterations, hash, failures, autoLockSeconds };
  if (blockedUntil !== undefined) lock.blockedUntil = blockedUntil;
  return lock;
}

/**
 * Random bytes for a salt. A salt only has to be unique, not secret, so when
 * the engine has no crypto.getRandomValues the time and Math.random are mixed
 * through HMAC-SHA-256 instead.
 */
export function randomSalt(length = SALT_BYTES): Uint8Array {
  const source = (globalThis as { crypto?: { getRandomValues?: (array: Uint8Array) => Uint8Array } }).crypto;
  const bytes = new Uint8Array(length);
  if (typeof source?.getRandomValues === 'function') return source.getRandomValues(bytes);
  for (let index = 0; index < length; index++) bytes[index] = Math.floor(Math.random() * 256);
  return pbkdf2Sha256(bytes, utf8(String(Date.now())), 1, length);
}
