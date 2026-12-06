import {
  MAX_AMOUNT,
  allocate,
  amountToInput,
  ceilDivide,
  findCurrency,
  formatMoney,
  formatShare,
  isMoney,
  parseAmount,
} from '../../src/domain/money';
import { seededRandom } from '../helpers';

const usd = findCurrency('USD')!;
const jpy = findCurrency('JPY')!;
const kwd = findCurrency('KWD')!;

describe('parseAmount', () => {
  it.each([
    ['12', 1200],
    ['12.5', 1250],
    ['12.05', 1205],
    ['0.01', 1],
    ['.5', 50],
    ['5.', 500],
    ['1,234.56', 123456],
    [' 1 000 ', 100000],
    ['007', 700],
    ['0', 0],
  ])('reads %p as %p cents', (text, cents) => {
    expect(parseAmount(text, usd)).toEqual({ ok: true, amount: cents });
  });

  it('never goes through a float, so 0.1 + 0.2 style errors cannot happen', () => {
    expect(parseAmount('0.29', usd)).toEqual({ ok: true, amount: 29 });
    expect(parseAmount('1.15', usd)).toEqual({ ok: true, amount: 115 });
    expect(parseAmount('4.35', usd)).toEqual({ ok: true, amount: 435 });
  });

  it('follows the currency digits', () => {
    expect(parseAmount('5000', jpy)).toEqual({ ok: true, amount: 5000 });
    expect(parseAmount('5000.5', jpy)).toEqual({ ok: false, error: 'JPY amounts have no decimals.' });
    expect(parseAmount('1.234', kwd)).toEqual({ ok: true, amount: 1234 });
    expect(parseAmount('1.5', kwd)).toEqual({ ok: true, amount: 1500 });
    expect(parseAmount('1.234', usd)).toEqual({ ok: false, error: 'USD amounts have at most 2 decimals.' });
  });

  it.each(['', '  ', '.', '-5', '+5', '1.2.3', '12abc', '1e5', 'NaN'])('rejects %p', (text) => {
    expect(parseAmount(text, usd).ok).toBe(false);
  });

  it('rejects amounts beyond the limit, however many digits are typed', () => {
    expect(parseAmount('10000000000', usd)).toEqual({ ok: true, amount: MAX_AMOUNT });
    expect(parseAmount('10000000000.01', usd).ok).toBe(false);
    expect(parseAmount('9'.repeat(40), usd).ok).toBe(false);
  });
});

describe('formatMoney', () => {
  it('groups thousands and pads cents', () => {
    expect(formatMoney(0, usd)).toBe('$0.00');
    expect(formatMoney(5, usd)).toBe('$0.05');
    expect(formatMoney(123456789, usd)).toBe('$1,234,567.89');
    expect(formatMoney(-1999, usd)).toBe('-$19.99');
    expect(formatMoney(100000, usd)).toBe('$1,000.00');
  });

  it('handles currencies with no or three decimals', () => {
    expect(formatMoney(1234567, jpy)).toBe('¥1,234,567');
    expect(formatMoney(1005, kwd)).toBe('KD 1.005');
  });

  it('adds a plus sign only when asked and only above zero', () => {
    expect(formatMoney(250, usd, { signed: true })).toBe('+$2.50');
    expect(formatMoney(0, usd, { signed: true })).toBe('$0.00');
    expect(formatMoney(-250, usd, { signed: true })).toBe('-$2.50');
  });

  it('round-trips through the input format', () => {
    const random = seededRandom(7);
    for (let i = 0; i < 500; i++) {
      const amount = random.int(0, 10_000_000_000);
      for (const currency of [usd, jpy, kwd]) {
        expect(parseAmount(amountToInput(amount, currency), currency)).toEqual({ ok: true, amount });
      }
    }
  });
});

describe('allocate', () => {
  it('splits exactly, giving leftovers to the largest remainders', () => {
    expect(allocate(100, [1, 1, 1])).toEqual([34, 33, 33]);
    expect(allocate(10_000, [2, 1])).toEqual([6667, 3333]);
    expect(allocate(5, [0, 3, 1])).toEqual([0, 4, 1]);
    expect(allocate(-100, [1, 1, 1])).toEqual([-34, -33, -33]);
  });

  it('handles empty and all-zero weights', () => {
    expect(allocate(100, [])).toEqual([]);
    expect(allocate(100, [0, 0])).toEqual([0, 0]);
    expect(() => allocate(100, [1, -1])).toThrow();
  });

  it('always adds up to the total', () => {
    const random = seededRandom(3);
    for (let i = 0; i < 300; i++) {
      const weights = Array.from({ length: random.int(1, 12) }, () => random.int(0, 100_000));
      const total = random.int(-1_000_000, 1_000_000);
      const parts = allocate(total, weights);
      if (weights.some((weight) => weight > 0)) expect(parts.reduce((a, b) => a + b, 0)).toBe(total);
      parts.forEach((part, index) => weights[index] === 0 && expect(part).toBe(0));
    }
  });
});

describe('small helpers', () => {
  it('rounds division up', () => {
    expect(ceilDivide(100, 3)).toBe(34);
    expect(ceilDivide(99, 3)).toBe(33);
    expect(() => ceilDivide(10, 0)).toThrow();
  });

  it('formats shares', () => {
    expect(formatShare(10_000)).toBe('100%');
    expect(formatShare(1250)).toBe('12.5%');
    expect(formatShare(3333)).toBe('33.3%');
  });

  it('only accepts safe whole amounts', () => {
    expect(isMoney(5)).toBe(true);
    expect(isMoney(-5)).toBe(true);
    expect(isMoney(0.5)).toBe(false);
    expect(isMoney(MAX_AMOUNT + 1)).toBe(false);
    expect(isMoney('5')).toBe(false);
  });
});
