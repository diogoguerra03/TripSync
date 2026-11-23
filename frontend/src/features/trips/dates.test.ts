import {
  addDays,
  compareParts,
  daysBetween,
  formatIsoParts,
  fromDayNumber,
  getTripStatus,
  normalizeDateText,
  parseDateRange,
  parseIsoDate,
  parseIsoParts,
  toDayNumber,
  weekdayOf,
} from './dates';

describe('parseIsoDate', () => {
  it('parses a valid date as a local calendar date', () => {
    const date = parseIsoDate('2027-03-12');
    expect(date).not.toBeNull();
    expect([date!.getFullYear(), date!.getMonth(), date!.getDate()]).toEqual([2027, 2, 12]);
  });

  it('rejects dates that do not exist instead of rolling them over', () => {
    expect(parseIsoDate('2027-02-31')).toBeNull();
    expect(parseIsoDate('2027-04-31')).toBeNull();
    expect(parseIsoDate('2027-01-00')).toBeNull();
  });

  it('rejects an invalid month', () => {
    expect(parseIsoDate('2027-13-01')).toBeNull();
    expect(parseIsoDate('2027-00-10')).toBeNull();
  });

  it('handles leap years', () => {
    expect(parseIsoDate('2028-02-29')).not.toBeNull();
    expect(parseIsoDate('2000-02-29')).not.toBeNull();
    expect(parseIsoDate('2027-02-29')).toBeNull();
    expect(parseIsoDate('2100-02-29')).toBeNull();
  });

  it('rejects malformed strings', () => {
    expect(parseIsoDate('')).toBeNull();
    expect(parseIsoDate('2027-3-12')).toBeNull();
    expect(parseIsoDate('12/03/2027')).toBeNull();
    expect(parseIsoDate('2027-03-12T00:00:00Z')).toBeNull();
    expect(parseIsoDate(' 2027-03-12')).toBeNull();
  });

  it('rejects values that are not strings', () => {
    expect(parseIsoDate(undefined as unknown as string)).toBeNull();
    expect(parseIsoDate(null as unknown as string)).toBeNull();
    expect(parseIsoDate(20270312 as unknown as string)).toBeNull();
    expect(parseIsoDate(new Date(2027, 2, 12) as unknown as string)).toBeNull();
  });
});

describe('parseDateRange', () => {
  it('accepts a range and a one-day trip', () => {
    expect(parseDateRange('2027-03-12', '2027-03-18')).not.toBeNull();
    expect(parseDateRange('2027-03-12', '2027-03-12')).not.toBeNull();
  });

  it('rejects an invalid date or an end before the start', () => {
    expect(parseDateRange('2027-02-31', '2027-03-18')).toBeNull();
    expect(parseDateRange('2027-03-12', 'soon')).toBeNull();
    expect(parseDateRange('2027-03-18', '2027-03-12')).toBeNull();
  });
});

describe('getTripStatus', () => {
  // Local-time constructors, matching how the code reads `now`.
  const noon = (y: number, m: number, d: number) => new Date(y, m - 1, d, 12, 0, 0);

  it('is upcoming before the first day', () => {
    expect(getTripStatus('2027-03-12', '2027-03-18', noon(2027, 3, 1))).toBe('upcoming');
    expect(getTripStatus('2027-03-12', '2027-03-18', new Date(2027, 2, 11, 23, 59, 59))).toBe(
      'upcoming',
    );
  });

  it('is active from the first to the last day, both included', () => {
    expect(getTripStatus('2027-03-12', '2027-03-18', new Date(2027, 2, 12, 0, 0, 0))).toBe(
      'active',
    );
    expect(getTripStatus('2027-03-12', '2027-03-18', noon(2027, 3, 15))).toBe('active');
    expect(getTripStatus('2027-03-12', '2027-03-18', noon(2027, 3, 18))).toBe('active');
    expect(getTripStatus('2027-03-12', '2027-03-18', new Date(2027, 2, 18, 23, 59, 59))).toBe(
      'active',
    );
  });

  it('is past from the day after the last day', () => {
    expect(getTripStatus('2027-03-12', '2027-03-18', new Date(2027, 2, 19, 0, 0, 0))).toBe('past');
    expect(getTripStatus('2025-08-01', '2025-08-09', noon(2027, 1, 1))).toBe('past');
  });

  it('counts a one-day trip as active on that day, upcoming before and past after', () => {
    expect(getTripStatus('2027-03-12', '2027-03-12', noon(2027, 3, 11))).toBe('upcoming');
    expect(getTripStatus('2027-03-12', '2027-03-12', noon(2027, 3, 12))).toBe('active');
    expect(getTripStatus('2027-03-12', '2027-03-12', noon(2027, 3, 13))).toBe('past');
  });

  it('crosses year boundaries', () => {
    expect(getTripStatus('2026-12-28', '2027-01-03', noon(2027, 1, 3))).toBe('active');
    expect(getTripStatus('2026-12-28', '2027-01-03', noon(2027, 1, 4))).toBe('past');
  });

  it('keeps trips with untrustworthy dates upcoming so they stay visible', () => {
    const now = noon(2030, 1, 1);
    expect(getTripStatus('2027-03-12', 'not-a-date', now)).toBe('upcoming');
    expect(getTripStatus('2027-03-12', '2027-02-31', now)).toBe('upcoming');
    // End before start: consistent with formatDateRange, which falls back to the raw strings.
    expect(getTripStatus('2027-03-18', '2027-03-12', now)).toBe('upcoming');
  });
});

// The project has no Node type definitions; these are the few functions used below.
declare const __dirname: string;
const { execFileSync } = jest.requireActual('node:child_process') as {
  execFileSync: (file: string, args: string[], options: object) => string;
};
const { join } = jest.requireActual('node:path') as { join: (...parts: string[]) => string };
const { pathToFileURL } = jest.requireActual('node:url') as {
  pathToFileURL: (path: string) => { href: string };
};

describe('integer date helpers', () => {
  it('parseIsoParts is strict', () => {
    expect(parseIsoParts('2027-03-12')).toEqual({ y: 2027, m: 3, d: 12 });
    expect(parseIsoParts('2028-02-29')).toEqual({ y: 2028, m: 2, d: 29 });
    expect(parseIsoParts('2027-02-29')).toBeNull();
    expect(parseIsoParts('2100-02-29')).toBeNull();
    expect(parseIsoParts('2027-3-12')).toBeNull();
    expect(parseIsoParts(' 2027-03-12')).toBeNull();
    expect(parseIsoParts('2027-03-12T00:00')).toBeNull();
    expect(parseIsoParts(20270312 as unknown as string)).toBeNull();
  });

  it('formatIsoParts pads and round-trips', () => {
    expect(formatIsoParts({ y: 2027, m: 3, d: 2 })).toBe('2027-03-02');
    expect(formatIsoParts(parseIsoParts('2000-01-01')!)).toBe('2000-01-01');
  });

  it('counts days across month, year and leap boundaries', () => {
    const p = (iso: string) => parseIsoParts(iso)!;
    expect(daysBetween(p('2027-03-12'), p('2027-03-12'))).toBe(0);
    expect(daysBetween(p('2027-03-12'), p('2027-03-18'))).toBe(6);
    expect(daysBetween(p('2027-03-18'), p('2027-03-12'))).toBe(-6);
    expect(daysBetween(p('2027-02-28'), p('2027-03-01'))).toBe(1);
    expect(daysBetween(p('2028-02-28'), p('2028-03-01'))).toBe(2);
    expect(daysBetween(p('2027-01-01'), p('2028-01-01'))).toBe(365);
    expect(daysBetween(p('2028-01-01'), p('2029-01-01'))).toBe(366);
    expect(daysBetween(p('2000-01-01'), p('2100-12-31'))).toBe(36889);
  });

  it('addDays and day numbers round-trip over the supported years', () => {
    expect(addDays({ y: 2027, m: 12, d: 31 }, 1)).toEqual({ y: 2028, m: 1, d: 1 });
    expect(addDays({ y: 2028, m: 3, d: 1 }, -1)).toEqual({ y: 2028, m: 2, d: 29 });
    expect(addDays({ y: 2028, m: 1, d: 1 }, 365)).toEqual({ y: 2028, m: 12, d: 31 });
    for (
      let n = toDayNumber({ y: 2000, m: 1, d: 1 });
      n <= toDayNumber({ y: 2100, m: 12, d: 31 });
      n += 7
    ) {
      expect(toDayNumber(fromDayNumber(n))).toBe(n);
    }
  });

  it('knows the weekday', () => {
    expect(weekdayOf({ y: 1970, m: 1, d: 1 })).toBe(4); // Thursday
    expect(weekdayOf({ y: 2027, m: 3, d: 12 })).toBe(5); // Friday
    expect(weekdayOf({ y: 2000, m: 1, d: 1 })).toBe(6); // Saturday
  });

  it('compareParts orders by year, month, day', () => {
    expect(compareParts({ y: 2027, m: 3, d: 12 }, { y: 2027, m: 3, d: 13 })).toBeLessThan(0);
    expect(compareParts({ y: 2028, m: 1, d: 1 }, { y: 2027, m: 12, d: 31 })).toBeGreaterThan(0);
    expect(compareParts({ y: 2027, m: 1, d: 1 }, { y: 2027, m: 1, d: 1 })).toBe(0);
  });
});

/**
 * Jest gives each test file its own copy of `process.env`, so changing TZ in a test does not change
 * how `Date` behaves. To check the helpers in other time zones (including a DST change, the zone
 * +14:00, and Samoa, which skipped 30 December 2011 entirely) the file is run by a child Node
 * process with TZ set. Node 22.18+ runs .ts files directly, so the real module is exercised.
 */
const canRunTypeScript = Number(process.versions.node.split('.')[0]) >= 24;
(canRunTypeScript ? describe : describe.skip)('independent of the time zone', () => {
  const script = `
    const m = await import(${JSON.stringify(pathToFileURL(join(__dirname, 'dates.ts')).href)});
    const p = (s) => m.parseIsoParts(s);
    const at = (...a) => new Date(...a);
    console.log(JSON.stringify({
      tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
      between: [
        m.daysBetween(p('2027-03-13'), p('2027-03-15')),
        m.daysBetween(p('2027-11-06'), p('2027-11-08')),
        m.daysBetween(p('2011-12-29'), p('2011-12-31')),
        m.daysBetween(p('2027-01-01'), p('2028-01-01')),
      ],
      add: m.formatIsoParts(m.addDays(p('2027-03-13'), 2)),
      status: [
        m.getTripStatus('2027-03-10', '2027-03-14', at(2027, 2, 14, 23, 59, 59)),
        m.getTripStatus('2027-03-10', '2027-03-14', at(2027, 2, 15, 0, 0, 0)),
        m.getTripStatus('2027-11-01', '2027-11-07', at(2027, 10, 7, 23, 30)),
        m.getTripStatus('2027-11-01', '2027-11-07', at(2027, 10, 8, 0, 30)),
        m.getTripStatus('2011-12-20', '2011-12-30', at(2011, 11, 29, 12)),
        m.getTripStatus('2011-12-20', '2011-12-30', at(2011, 11, 31, 12)),
      ],
      today: m.formatIsoParts(m.todayParts(at(2027, 5, 15, 23, 59, 59))),
    }));
  `;
  const expected = {
    between: [2, 2, 2, 365],
    add: '2027-03-15',
    status: ['active', 'past', 'active', 'past', 'active', 'past'],
    today: '2027-06-15',
  };

  it.each(['UTC', 'America/Los_Angeles', 'Europe/Lisbon', 'Pacific/Kiritimati', 'Pacific/Apia'])(
    'gives the same answers in %s',
    (tz) => {
      const out = execFileSync(
        process.execPath,
        ['--input-type=module', '--no-warnings', '-e', script],
        { env: { ...process.env, TZ: tz }, encoding: 'utf8' },
      );
      const result = JSON.parse(out) as typeof expected & { tz: string };
      expect(result.tz).toBe(tz);
      expect({ ...result, tz: undefined }).toEqual({ ...expected, tz: undefined });
    },
  );
});

describe('normalizeDateText', () => {
  it.each([
    ['2027-3-5', '2027-03-05'],
    ['2027-03-5', '2027-03-05'],
    ['2027/3/12', '2027-03-12'],
    ['2027.3.12', '2027-03-12'],
    ['20270312', '2027-03-12'],
    [' 2027-3-5 ', '2027-03-05'],
    ['2027-03-12', '2027-03-12'],
    // Only the shape is looked at; validation decides whether it is a date.
    ['2027-13-45', '2027-13-45'],
  ])('%s becomes %s', (input, expected) => {
    expect(normalizeDateText(input)).toBe(expected);
  });

  it.each(['', '2027', '2027-3', '2027-03-', '202703', '2027031', '12-03-2027', '2027-123-4', 'x'])(
    'leaves %p alone',
    (input) => {
      expect(normalizeDateText(input)).toBe(input);
    },
  );
});
