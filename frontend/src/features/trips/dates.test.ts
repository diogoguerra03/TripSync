import { getTripStatus, parseDateRange, parseIsoDate } from './dates';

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

  it('is upcoming before the trip and during it', () => {
    expect(getTripStatus('2027-03-12', '2027-03-18', noon(2027, 3, 1))).toBe('upcoming');
    expect(getTripStatus('2027-03-12', '2027-03-18', noon(2027, 3, 15))).toBe('upcoming');
  });

  it('is still upcoming on the last day, even late in the evening', () => {
    expect(getTripStatus('2027-03-12', '2027-03-18', noon(2027, 3, 18))).toBe('upcoming');
    expect(getTripStatus('2027-03-12', '2027-03-18', new Date(2027, 2, 18, 23, 59, 59))).toBe(
      'upcoming',
    );
  });

  it('is past from the day after the last day', () => {
    expect(getTripStatus('2027-03-12', '2027-03-18', new Date(2027, 2, 19, 0, 0, 0))).toBe('past');
    expect(getTripStatus('2025-08-01', '2025-08-09', noon(2027, 1, 1))).toBe('past');
  });

  it('counts a one-day trip as upcoming on that day and past after', () => {
    expect(getTripStatus('2027-03-12', '2027-03-12', noon(2027, 3, 12))).toBe('upcoming');
    expect(getTripStatus('2027-03-12', '2027-03-12', noon(2027, 3, 13))).toBe('past');
  });

  it('crosses year boundaries', () => {
    expect(getTripStatus('2026-12-28', '2027-01-03', noon(2027, 1, 3))).toBe('upcoming');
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
