import { isTripActive, tripDuration } from './dates';
import { formatDuration } from './format';

describe('tripDuration', () => {
  it.each([
    // Inclusive days, nights between.
    ['2027-03-12', '2027-03-18', 7, 6],
    ['2027-03-12', '2027-03-12', 1, 0],
    ['2027-03-12', '2027-03-13', 2, 1],
    // Month and year crossings.
    ['2027-01-30', '2027-02-02', 4, 3],
    ['2027-12-30', '2028-01-02', 4, 3],
    ['2027-12-31', '2028-01-01', 2, 1],
    // Leap day: 2028 has a 29 Feb, 2027 does not.
    ['2028-02-28', '2028-03-01', 3, 2],
    ['2027-02-28', '2027-03-01', 2, 1],
    // Daylight saving changes (Europe 28 Mar and 31 Oct 2027, US 14 Mar and 7 Nov 2027): a calendar
    // day is never 23 or 25 hours long here.
    ['2027-03-27', '2027-03-29', 3, 2],
    ['2027-03-13', '2027-03-15', 3, 2],
    ['2027-10-30', '2027-11-01', 3, 2],
    ['2027-11-06', '2027-11-08', 3, 2],
    // The longest trip the server accepts: end minus start of 365 days.
    ['2027-01-01', '2028-01-01', 366, 365],
  ])('%s to %s is %i days and %i nights', (start, end, days, nights) => {
    expect(tripDuration(start, end)).toEqual({ days, nights });
  });

  it.each([
    ['2027-03-18', '2027-03-12'],
    ['2027-02-30', '2027-03-12'],
    ['nope', '2027-03-12'],
    ['2027-03-12', ''],
  ])('is null for %p to %p', (start, end) => {
    expect(tripDuration(start, end)).toBeNull();
  });
});

describe('formatDuration', () => {
  it.each([
    ['2027-03-12', '2027-03-18', '7 days · 6 nights'],
    ['2027-03-12', '2027-03-13', '2 days · 1 night'],
    ['2027-03-12', '2027-03-12', '1 day'],
    ['2027-03-27', '2027-03-29', '3 days · 2 nights'],
  ])('%s to %s reads %s', (start, end, text) => {
    expect(formatDuration(start, end)).toBe(text);
  });

  it('is null when the dates cannot be trusted', () => {
    expect(formatDuration('2027-03-18', '2027-03-12')).toBeNull();
  });
});

describe('isTripActive', () => {
  const at = (iso: string) => new Date(`${iso}T12:00:00`);

  it('is true from the first to the last day, both included', () => {
    expect(isTripActive('2027-03-12', '2027-03-18', at('2027-03-11'))).toBe(false);
    expect(isTripActive('2027-03-12', '2027-03-18', at('2027-03-12'))).toBe(true);
    expect(isTripActive('2027-03-12', '2027-03-18', at('2027-03-15'))).toBe(true);
    expect(isTripActive('2027-03-12', '2027-03-18', at('2027-03-18'))).toBe(true);
    expect(isTripActive('2027-03-12', '2027-03-18', at('2027-03-19'))).toBe(false);
  });

  it('is false for dates that cannot be trusted', () => {
    expect(isTripActive('2027-03-18', '2027-03-12', at('2027-03-15'))).toBe(false);
  });
});
