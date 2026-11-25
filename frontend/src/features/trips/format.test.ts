import {
  formatDateRange,
  formatInstant,
  formatLongInstant,
  formatLongDate,
  formatShortDate,
} from './format';

describe('formatDateRange', () => {
  it('omits the start year when both dates are in the same year', () => {
    expect(formatDateRange('2027-03-12', '2027-03-18')).toBe('12 Mar - 18 Mar 2027');
    expect(formatDateRange('2027-01-30', '2027-02-02')).toBe('30 Jan - 2 Feb 2027');
  });

  it('shows both years when the range crosses a year boundary', () => {
    expect(formatDateRange('2026-12-28', '2027-01-03')).toBe('28 Dec 2026 - 3 Jan 2027');
  });

  it('falls back to the raw strings when a date is invalid', () => {
    expect(formatDateRange('2027-02-31', '2027-03-18')).toBe('2027-02-31 - 2027-03-18');
    expect(formatDateRange('2027-03-12', 'soon')).toBe('2027-03-12 - soon');
  });

  it('falls back to the raw strings when the end is before the start', () => {
    expect(formatDateRange('2027-03-18', '2027-03-12')).toBe('2027-03-18 - 2027-03-12');
  });
});

describe('formatShortDate / formatLongDate', () => {
  it('echoes a date with its weekday', () => {
    expect(formatShortDate('2027-03-12')).toBe('Fri 12 Mar 2027');
    expect(formatShortDate('2028-02-29')).toBe('Tue 29 Feb 2028');
    expect(formatLongDate({ y: 2027, m: 3, d: 12 })).toBe('Friday 12 March 2027');
  });

  it('is null for text that is not a date', () => {
    expect(formatShortDate('2027-02-29')).toBeNull();
    expect(formatShortDate('12/03/2027')).toBeNull();
  });
});

describe('formatLongInstant', () => {
  it('shows the day in the device time zone with the full month name', () => {
    expect(formatLongInstant(new Date(2026, 11, 24, 15, 0).toISOString())).toBe('24 December 2026');
    expect(formatLongInstant(new Date(2027, 0, 3, 0, 5).toISOString())).toBe('3 January 2027');
  });

  it('is null for text that is not a date', () => {
    expect(formatLongInstant('soon')).toBeNull();
  });
});

describe('formatInstant', () => {
  it('shows a UTC instant in the device time zone, to the minute', () => {
    expect(formatInstant(new Date(2027, 2, 12, 14, 5).toISOString())).toBe('12 Mar 2027, 14:05');
    expect(formatInstant(new Date(2027, 11, 1, 0, 9).toISOString())).toBe('1 Dec 2027, 00:09');
  });

  it('is null for text that is not a date', () => {
    expect(formatInstant('soon')).toBeNull();
    expect(formatInstant('')).toBeNull();
  });
});
