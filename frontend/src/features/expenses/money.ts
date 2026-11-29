/**
 * Money is a whole number of the currency's minor unit (cents; whole yen), as the server stores it.
 * Nothing here uses floating-point arithmetic on amounts: text is read into an integer digit by
 * digit and written back from one. The server is the authority; these only read, show and preview.
 */

export const CURRENCIES = [
  'EUR',
  'USD',
  'GBP',
  'CHF',
  'SEK',
  'NOK',
  'DKK',
  'PLN',
  'CZK',
  'CAD',
  'AUD',
  'BRL',
  'JPY',
] as const;
export type Currency = (typeof CURRENCIES)[number];

export const CURRENCY_NAME: Record<Currency, string> = {
  EUR: 'Euro',
  USD: 'US dollar',
  GBP: 'Pound sterling',
  CHF: 'Swiss franc',
  SEK: 'Swedish krona',
  NOK: 'Norwegian krone',
  DKK: 'Danish krone',
  PLN: 'Polish złoty',
  CZK: 'Czech koruna',
  CAD: 'Canadian dollar',
  AUD: 'Australian dollar',
  BRL: 'Brazilian real',
  JPY: 'Japanese yen',
};

/** The largest single amount the server accepts, in minor units. */
export const MAX_AMOUNT_MINOR = 99_999_999_999;
export const MAX_SHARES = 50;

export type MoneyProblem = 'empty' | 'format' | 'decimals' | 'zero' | 'range';
export type ParsedMoney = { ok: true; minor: number } | { ok: false; problem: MoneyProblem };

/**
 * A typed amount: digits with an optional dot or comma and at most `digits` decimals. No thousands
 * separators, signs or exponents, and extra decimals are refused, never rounded away.
 */
export function parseMoney(text: string, digits: number): ParsedMoney {
  const trimmed = text.trim();
  if (!trimmed) return { ok: false, problem: 'empty' };
  const match = /^(\d+)(?:[.,](\d+))?$/.exec(trimmed);
  if (!match) return { ok: false, problem: 'format' };
  const [, whole, fraction = ''] = match;
  if (fraction.length > digits) return { ok: false, problem: 'decimals' };
  const all = (whole + fraction.padEnd(digits, '0')).replace(/^0+(?=\d)/, '');
  // Compared as a length first, so that no number beyond exactness is ever made.
  if (all.length > String(MAX_AMOUNT_MINOR).length) return { ok: false, problem: 'range' };
  const minor = Number(all);
  if (minor === 0) return { ok: false, problem: 'zero' };
  if (minor > MAX_AMOUNT_MINOR) return { ok: false, problem: 'range' };
  return { ok: true, minor };
}

export function moneyProblemMessage(problem: MoneyProblem, digits: number): string {
  switch (problem) {
    case 'empty':
      return 'Enter an amount.';
    case 'format':
      return 'Use digits, with a dot or comma for decimals.';
    case 'decimals':
      return digits === 0
        ? 'This currency has no decimals.'
        : `Use at most ${digits} decimal places.`;
    case 'zero':
      return 'The amount must be more than zero.';
    case 'range':
      return 'That amount is too large.';
  }
}

/** The whole and decimal digits of an integer amount, without its sign. */
function split(minor: number, digits: number): [string, string] {
  const text = String(Math.abs(minor)).padStart(digits + 1, '0');
  return digits === 0 ? [text, ''] : [text.slice(0, -digits), text.slice(-digits)];
}

/** What an amount field starts with: no thousands separators, so that it parses back. */
export function amountText(minor: number, digits: number): string {
  const [whole, fraction] = split(minor, digits);
  return fraction ? `${whole}.${fraction}` : whole;
}

/** Keeps a number on the line of its currency. */
const NBSP = '\u00a0';

/**
 * How each currency is written, no two alike: the dollars say whose they are, and where there is no
 * symbol of its own (the franc, the three kronor) the code stays. A table rather than `Intl`, which
 * differs between platforms and takes floating-point numbers.
 */
const WRITTEN: Record<Currency, (number: string) => string> = {
  EUR: (n) => `€${n}`,
  USD: (n) => `US$${n}`,
  GBP: (n) => `£${n}`,
  CHF: (n) => `CHF${NBSP}${n}`,
  SEK: (n) => `SEK${NBSP}${n}`,
  NOK: (n) => `NOK${NBSP}${n}`,
  DKK: (n) => `DKK${NBSP}${n}`,
  PLN: (n) => `${n}${NBSP}zł`,
  CZK: (n) => `${n}${NBSP}Kč`,
  CAD: (n) => `CA$${n}`,
  AUD: (n) => `A$${n}`,
  BRL: (n) => `R$${n}`,
  JPY: (n) => `¥${n}`,
};

/** "€1,234.56", with the decimals the server gave for the currency. */
export function formatMoney(minor: number, currency: Currency, digits: number): string {
  const [whole, fraction] = split(minor, digits);
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const sign = minor < 0 ? '-' : '';
  return sign + WRITTEN[currency](`${grouped}${fraction ? `.${fraction}` : ''}`);
}

/** The order of participant ids as the server has it: their lower-case text. */
export const byId = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * An equal split, as the server works it out: everybody gets `total / n` and the first `total % n`
 * participants in id order one unit more. Null when it cannot be done (nobody, too many, or fewer
 * units than people).
 */
export function equalShares(total: number, ids: readonly string[]): Map<string, number> | null {
  const sorted = [...ids].sort(byId);
  const n = sorted.length;
  if (!Number.isSafeInteger(total) || n < 1 || n > MAX_SHARES || total < n) return null;
  const remainder = total % n;
  const base = (total - remainder) / n;
  return new Map(sorted.map((id, i) => [id, i < remainder ? base + 1 : base]));
}

export type ExactState = {
  /** The sum of the amounts that could be read. */
  allocated: number;
  /** Total minus allocated; negative when too much is assigned. Null without a total. */
  remaining: number | null;
  /** Every selected person has a positive amount and they add up to the total. */
  complete: boolean;
};

/** Where an exact split stands. Amounts that cannot be read count as nothing and never complete. */
export function exactState(
  total: number | null,
  amounts: readonly string[],
  digits: number,
): ExactState {
  let allocated = 0;
  let unreadable = false;
  for (const text of amounts) {
    const parsed = parseMoney(text, digits);
    if (parsed.ok) allocated += parsed.minor;
    else unreadable = true;
  }
  const remaining = total === null ? null : total - allocated;
  return {
    allocated,
    remaining,
    complete: !unreadable && amounts.length > 0 && remaining === 0,
  };
}
