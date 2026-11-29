import { newClientKey } from './clientKey';
import {
  amountText,
  CURRENCIES,
  equalShares,
  exactState,
  formatMoney,
  MAX_AMOUNT_MINOR,
  parseMoney,
} from './money';

// The platform's random source, counting up so that the shape can be checked.
jest.mock('expo-crypto', () => ({
  getRandomValues: (array: Uint8Array) => array.fill(0xff),
}));

/** The same cases as the backend's SplitsTest: a client preview has to agree with the server. */
const A = '00000000-0000-0000-0000-00000000000a';
const B = '7fffffff-0000-0000-0000-00000000000b';
const C = 'f0000000-0000-0000-0000-00000000000c';

describe('reading a typed amount', () => {
  it.each([
    ['10', 2, 1000],
    ['10.5', 2, 1050],
    ['10,05', 2, 1005],
    [' 0.01 ', 2, 1],
    ['007', 2, 700],
    ['1000', 0, 1000],
    ['999999999.99', 2, MAX_AMOUNT_MINOR],
    ['99999999999', 0, MAX_AMOUNT_MINOR],
    // A value that floating point would get wrong.
    ['1.15', 2, 115],
    ['4.35', 2, 435],
  ])('reads %p with %i decimals as %i', (text, digits, minor) => {
    expect(parseMoney(text, digits)).toEqual({ ok: true, minor });
  });

  it.each([
    ['', 2, 'empty'],
    ['0', 2, 'zero'],
    ['0.00', 2, 'zero'],
    ['10.005', 2, 'decimals'],
    ['10.5', 0, 'decimals'],
    ['1,000.00', 2, 'format'],
    ['1.000,00', 2, 'format'],
    ['1 000', 2, 'format'],
    ['-5', 2, 'format'],
    ['1e3', 2, 'format'],
    ['.5', 2, 'format'],
    ['5.', 2, 'format'],
    ['abc', 2, 'format'],
    ['1000000000', 2, 'range'],
    ['100000000000', 0, 'range'],
    ['9'.repeat(40), 2, 'range'],
  ])('refuses %p with %i decimals as %s', (text, digits, problem) => {
    expect(parseMoney(text, digits)).toEqual({ ok: false, problem });
  });

  it('takes a thousands comma for too many decimals, never for a thousand', () => {
    expect(parseMoney('1,000', 2)).toEqual({ ok: false, problem: 'decimals' });
  });
});

describe('writing an amount', () => {
  it('groups thousands and keeps the decimals it is given', () => {
    expect(formatMoney(123456789, 'EUR', 2)).toBe('€1,234,567.89');
    expect(formatMoney(5, 'EUR', 2)).toBe('€0.05');
    expect(formatMoney(-2333, 'GBP', 2)).toBe('-£23.33');
    expect(formatMoney(1500, 'JPY', 0)).toBe('¥1,500');
    // The server's digits count, not an assumption about the currency.
    expect(formatMoney(1500, 'JPY', 2)).toBe('¥15.00');
    expect(formatMoney(MAX_AMOUNT_MINOR, 'USD', 2)).toBe('US$999,999,999.99');
    expect(formatMoney(199_999_999_998_000, 'EUR', 2)).toBe('€1,999,999,999,980.00');
  });

  it('writes each of the currencies in its own way', () => {
    const written = CURRENCIES.map((code) =>
      formatMoney(10_000, code, code === 'JPY' ? 0 : 2).replace('\u00a0', ' '),
    );
    expect(written).toEqual([
      '€100.00',
      'US$100.00',
      '£100.00',
      'CHF 100.00',
      'SEK 100.00',
      'NOK 100.00',
      'DKK 100.00',
      '100.00 zł',
      '100.00 Kč',
      'CA$100.00',
      'A$100.00',
      'R$100.00',
      '¥10,000',
    ]);
    expect(new Set(written).size).toBe(CURRENCIES.length);
  });

  it('never breaks a line between a number and its currency', () => {
    for (const code of CURRENCIES) expect(formatMoney(1, code, 2)).not.toContain(' ');
  });

  it('writes what it reads back, for every size and both precisions', () => {
    for (const digits of [0, 2]) {
      for (const minor of [1, 9, 10, 99, 100, 101, 123456, MAX_AMOUNT_MINOR]) {
        expect(parseMoney(amountText(minor, digits), digits)).toEqual({ ok: true, minor });
      }
    }
  });

  it('knows thirteen currencies', () => {
    expect(CURRENCIES).toHaveLength(13);
  });
});

describe('splitting', () => {
  it('gives the remainder to the first ids in text order, whatever the order given', () => {
    expect([...equalShares(10_000, [C, B, A])!]).toEqual([
      [A, 3334],
      [B, 3333],
      [C, 3333],
    ]);
    expect([...equalShares(5, [C, A, B])!.values()]).toEqual([2, 2, 1]);
    expect([...equalShares(1000, [A, B, C])!.values()]).toEqual([334, 333, 333]);
    expect([...equalShares(MAX_AMOUNT_MINOR, [A, B])!.values()]).toEqual([
      50_000_000_000, 49_999_999_999,
    ]);
  });

  it('refuses nobody, a share of nothing and more than fifty', () => {
    expect(equalShares(100, [])).toBeNull();
    expect(equalShares(2, [A, B, C])).toBeNull();
    expect(
      equalShares(
        1000,
        Array.from({ length: 51 }, (_, i) => `id-${i}`),
      ),
    ).toBeNull();
  });

  it('always adds up exactly', () => {
    let seed = 7;
    const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    for (let round = 0; round < 500; round++) {
      const ids = Array.from({ length: 1 + random(50) }, (_, i) => `p${i}`);
      const total = ids.length + random(1_000_000_000);
      const shares = [...equalShares(total, ids)!.values()];
      expect(shares.reduce((a, b) => a + b, 0)).toBe(total);
      expect(Math.max(...shares) - Math.min(...shares)).toBeLessThanOrEqual(1);
    }
  });

  it('says what is left or too much, and completes only on an exact sum of readable amounts', () => {
    expect(exactState(1000, ['3', '3,5'], 2)).toEqual({
      allocated: 650,
      remaining: 350,
      complete: false,
    });
    expect(exactState(1000, ['6', '5'], 2)).toMatchObject({ remaining: -100, complete: false });
    expect(exactState(1000, ['4', '6'], 2)).toMatchObject({ remaining: 0, complete: true });
    expect(exactState(1000, ['10', ''], 2)).toMatchObject({ remaining: 0, complete: false });
    expect(exactState(1000, ['10', '0'], 2)).toMatchObject({ complete: false });
    expect(exactState(null, ['1'], 2)).toMatchObject({ remaining: null, complete: false });
  });
});

describe('client keys', () => {
  it('are version 4 UUIDs from the platform’s random bytes', () => {
    expect(newClientKey()).toBe('ffffffff-ffff-4fff-bfff-ffffffffffff');
  });
});
