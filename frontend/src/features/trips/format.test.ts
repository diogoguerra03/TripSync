import { formatDateRange, formatParticipants } from './format';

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

describe('formatParticipants', () => {
  it('pluralizes', () => {
    expect(formatParticipants(1)).toBe('1 traveler');
    expect(formatParticipants(4)).toBe('4 travelers');
  });
});
