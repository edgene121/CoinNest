import {
  FIRST_WAIT_MS,
  MAX_WAIT_MS,
  attemptUnlock,
  changePin,
  checkPin,
  createLock,
  describeAutoLock,
  needsUnlock,
  parseLock,
  pinError,
  randomSalt,
  setAutoLock,
  waitAfter,
} from '../../src/domain/security/lock';
import { equalBytes, fromHex, hmacSha256, pbkdf2Sha256, sha256, toHex, utf8 } from '../../src/domain/security/sha256';

const hex = (bytes: Uint8Array) => toHex(bytes);

describe('SHA-256', () => {
  it.each([
    ['', 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'],
    ['abc', 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'],
    ['abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq', '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1'],
  ])('hashes %j', (input, expected) => {
    expect(hex(sha256(utf8(input)))).toBe(expected);
  });

  it('hashes a million bytes across many blocks', () => {
    expect(hex(sha256(new Uint8Array(1_000_000).fill(0x61)))).toBe('cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0');
  });

  it('pads correctly around the block boundary', () => {
    // 55, 56 and 64 bytes need one, two and two blocks of padding.
    expect(hex(sha256(utf8('a'.repeat(55))))).toBe('9f4390f8d30c2dd92ec9f095b65e2b9ae9b0a925a5258e241c9f1e910f734318');
    expect(hex(sha256(utf8('a'.repeat(56))))).toBe('b35439a4ac6f0948b6d6f9e3c6af0f5f590ce20f1bde7090ef7970686ec6738a');
    expect(hex(sha256(utf8('a'.repeat(64))))).toBe('ffe054fe7ae0cb6dc65c3af9b61d5209f439851db43d0ba5997337df154668eb');
  });
});

describe('HMAC-SHA-256 (RFC 4231)', () => {
  it('matches test case 1', () => {
    expect(hex(hmacSha256(new Uint8Array(20).fill(0x0b), utf8('Hi There')))).toBe('b0344c61d8db38535ca8afceaf0bf12b881dc200c9833da726e9376c2e32cff7');
  });
  it('matches test case 2', () => {
    expect(hex(hmacSha256(utf8('Jefe'), utf8('what do ya want for nothing?')))).toBe('5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843');
  });
  it('hashes a key longer than a block first (test case 6)', () => {
    expect(hex(hmacSha256(new Uint8Array(131).fill(0xaa), utf8('Test Using Larger Than Block-Size Key - Hash Key First')))).toBe(
      '60e431591ee0b67f0d8a26aacbf5b77f8e0bc6213728c5140546040f0ee37f54',
    );
  });
});

describe('PBKDF2-HMAC-SHA-256 (RFC 7914)', () => {
  it('matches the one-iteration vector', () => {
    expect(hex(pbkdf2Sha256(utf8('passwd'), utf8('salt'), 1, 64))).toBe(
      '55ac046e56e3089fec1691c22544b605f94185216dde0465e68b9d57c20dacbc49ca9cccf179b645991664b39d77ef317c71b845b1e30bd509112041d3a19783',
    );
  });
  it('matches the 80,000-iteration vector', () => {
    expect(hex(pbkdf2Sha256(utf8('Password'), utf8('NaCl'), 80_000, 64))).toBe(
      '4ddcd8f60b98be21830cee5ef22701f9641a4418d04c0414aeff08876b34ab56a1d425a1225833549adb841b51c9b3176a272bdebba1d078478f62b397f33c8d',
    );
  });
  it('refuses nonsense', () => {
    expect(() => pbkdf2Sha256(utf8('x'), utf8('y'), 0, 32)).toThrow();
    expect(() => pbkdf2Sha256(utf8('x'), utf8('y'), 1, 0)).toThrow();
  });
});

describe('bytes', () => {
  it('encodes UTF-8 and hex', () => {
    expect(hex(utf8('é€😀'))).toBe('c3a9e282acf09f9880');
    expect(hex(utf8('\ud800'))).toBe('efbfbd');
    expect(fromHex('00ff10')).toEqual(Uint8Array.from([0, 255, 16]));
    expect(fromHex('abc')).toBeNull();
    expect(fromHex('zz')).toBeNull();
    expect(equalBytes(Uint8Array.from([1, 2]), Uint8Array.from([1, 2]))).toBe(true);
    expect(equalBytes(Uint8Array.from([1, 2]), Uint8Array.from([1, 3]))).toBe(false);
    expect(equalBytes(Uint8Array.from([1]), Uint8Array.from([1, 2]))).toBe(false);
  });
});

describe('PIN lock', () => {
  const salt = Uint8Array.from({ length: 16 }, (_, index) => index);
  // Few iterations keep the tests fast; the app uses PIN_ITERATIONS.
  const lock = createLock('2580', salt, 1000);

  it.each([
    ['123', 'Use 4 to 8 digits.'],
    ['123456789', 'Use 4 to 8 digits.'],
    ['12a4', 'Use 4 to 8 digits.'],
    ['7777', 'Avoid repeating one digit.'],
    ['1234', 'Avoid digits in a row such as 1234.'],
    ['8765', 'Avoid digits in a row such as 1234.'],
    ['8901', 'Avoid digits in a row such as 1234.'],
    ['2580', null],
    ['13579', null],
  ])('judges %j', (pin, error) => {
    expect(pinError(pin)).toBe(error);
  });

  it('keeps only a salted hash and checks against it', () => {
    expect(lock).toEqual({ version: 1, salt: '000102030405060708090a0b0c0d0e0f', iterations: 1000, hash: expect.stringMatching(/^[0-9a-f]{64}$/), failures: 0, autoLockSeconds: 60 });
    expect(JSON.stringify(lock)).not.toContain('2580');
    expect(checkPin(lock, '2580')).toBe(true);
    expect(checkPin(lock, '2581')).toBe(false);
    expect(createLock('2580', Uint8Array.from({ length: 16 }, () => 9), 1000).hash).not.toBe(lock.hash);
    expect(() => createLock('1111', salt)).toThrow('Avoid repeating one digit.');
    expect(() => createLock('2580', new Uint8Array(4))).toThrow();
  });

  it('makes the wait grow after five wrong guesses', () => {
    expect([1, 4, 5, 6, 7, 20].map(waitAfter)).toEqual([0, 0, FIRST_WAIT_MS, 2 * FIRST_WAIT_MS, 4 * FIRST_WAIT_MS, MAX_WAIT_MS]);
    let current = lock;
    for (let guess = 1; guess <= 4; guess++) {
      const result = attemptUnlock(current, '0000', 1_000);
      expect(result).toMatchObject({ result: 'wrong', lock: { failures: guess } });
      current = result.lock;
    }
    const fifth = attemptUnlock(current, '0000', 1_000);
    expect(fifth).toEqual({ result: 'wrong', lock: { ...current, failures: 5, blockedUntil: 31_000 }, retryAt: 31_000 });
    // While waiting even the right PIN is not checked.
    expect(attemptUnlock(fifth.lock, '2580', 30_999)).toEqual({ result: 'blocked', lock: fifth.lock, retryAt: 31_000 });
    const sixth = attemptUnlock(fifth.lock, '0000', 31_000);
    expect(sixth).toMatchObject({ result: 'wrong', retryAt: 91_000 });
    const unlocked = attemptUnlock(sixth.lock, '2580', 91_000);
    expect(unlocked).toEqual({ result: 'unlocked', lock: lock });
  });

  it('changes the PIN with a fresh salt only after the current one', () => {
    const fresh = Uint8Array.from({ length: 16 }, () => 7);
    expect(() => changePin(lock, '0000', '4826', fresh)).toThrow('The current PIN is not right.');
    const changed = changePin(setAutoLock(lock, 300), '2580', '4826', fresh);
    expect(checkPin(changed, '4826')).toBe(true);
    expect(checkPin(changed, '2580')).toBe(false);
    expect(changed).toMatchObject({ salt: '07'.repeat(16), autoLockSeconds: 300, iterations: 1000 });
    expect(() => setAutoLock(lock, 42)).toThrow();
  });

  it('relocks after the chosen time away', () => {
    expect(needsUnlock(lock, 59_999)).toBe(false);
    expect(needsUnlock(lock, 60_000)).toBe(true);
    expect(needsUnlock(setAutoLock(lock, 0), 0)).toBe(true);
    expect([0, 60, 300, 900].map(describeAutoLock)).toEqual(['Every time', 'After 1 minute', 'After 5 minutes', 'After 15 minutes']);
  });

  it('reads only well-formed stored locks', () => {
    expect(parseLock(JSON.parse(JSON.stringify(lock)))).toEqual(lock);
    expect(parseLock({ ...lock, blockedUntil: 5 })).toEqual({ ...lock, blockedUntil: 5 });
    for (const broken of [null, 'x', { ...lock, version: 2 }, { ...lock, hash: 'abc' }, { ...lock, iterations: 10 }, { ...lock, autoLockSeconds: 7 }, { ...lock, failures: -1 }, { ...lock, salt: 'zz' }]) {
      expect(parseLock(broken)).toBeNull();
    }
  });

  it('makes salts that differ', () => {
    const first = randomSalt();
    expect(first).toHaveLength(16);
    expect(hex(randomSalt())).not.toBe(hex(first));
    const crypto = globalThis.crypto;
    Object.defineProperty(globalThis, 'crypto', { value: undefined, configurable: true });
    try {
      expect(hex(randomSalt(24))).toHaveLength(48);
    } finally {
      Object.defineProperty(globalThis, 'crypto', { value: crypto, configurable: true });
    }
  });
});
