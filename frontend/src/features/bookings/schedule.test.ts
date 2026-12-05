import {
  earliestEnd,
  emptyValues,
  END_BEFORE_START,
  isOutsideTrip,
  liveScheduleErrors,
  tripRange,
  validateValues,
  type BookingValues,
} from './logic';
import { zonedInstant } from './zonedTime';

jest.mock('@/lib/supabase', () => ({ supabase: { auth: {} } }));

const values = (extra: Partial<BookingValues>): BookingValues => ({
  ...emptyValues(),
  title: 'T',
  ...extra,
});
const ends = (
  start: [string, string?, string?],
  end: [string, string?, string?],
): Partial<BookingValues> => ({
  startDate: start[0],
  startTime: start[1] ?? '',
  startTimeZone: start[2] ?? '',
  endDate: end[0],
  endTime: end[1] ?? '',
  endTimeZone: end[2] ?? '',
});

describe('zonedInstant', () => {
  const at = (iso: string) => ({ kind: 'instant', at: Date.parse(iso) });

  it.each([
    ['2027-03-12', '14:30', 'UTC', '2027-03-12T14:30:00Z'],
    ['2027-07-01', '14:30', 'Europe/Lisbon', '2027-07-01T13:30:00Z'],
    ['2027-03-12', '00:00', 'Asia/Tokyo', '2027-03-11T15:00:00Z'],
    ['2027-03-12', '23:45', 'Asia/Kathmandu', '2027-03-12T18:00:00Z'],
    ['2027-01-01', '12:00', 'Pacific/Kiritimati', '2026-12-31T22:00:00Z'],
  ])('reads %s %s in %s', (date, time, zone, iso) => {
    expect(zonedInstant(date, time, zone)).toEqual(at(iso));
  });

  it.each([
    ['2027-03-28', '00:59', 'instant'],
    ['2027-03-28', '01:00', 'gap'],
    ['2027-03-28', '01:59', 'gap'],
    ['2027-03-28', '02:00', 'instant'],
    ['2027-10-31', '00:59', 'instant'],
    ['2027-10-31', '01:00', 'overlap'],
    ['2027-10-31', '01:59', 'overlap'],
    ['2027-10-31', '02:00', 'instant'],
  ])('finds the Lisbon clock changes: %s %s is %s', (date, time, kind) => {
    expect(zonedInstant(date, time, 'Europe/Lisbon')?.kind).toBe(kind);
  });

  it('says nothing about a zone the device does not know', () => {
    expect(zonedInstant('2027-03-12', '10:00', 'Mars/Base')).toBeNull();
  });
});

describe('the order of the two ends, as the server has it', () => {
  const endError = (extra: Partial<BookingValues>) => validateValues(values(extra)).endDate;

  it('orders two zoned ends by instant, equal allowed', () => {
    const lisbon = 'Europe/Lisbon';
    // Westward over the date line: lands the local day before.
    expect(
      endError(
        ends(
          ['2027-03-12', '12:00', 'Pacific/Auckland'],
          ['2027-03-11', '23:00', 'Pacific/Honolulu'],
        ),
      ),
    ).toBeUndefined();
    expect(
      endError(ends(['2027-03-12', '10:00', lisbon], ['2027-03-12', '10:00', 'UTC'])),
    ).toBeUndefined();
    expect(
      endError(ends(['2027-03-12', '10:00', lisbon], ['2027-03-12', '10:30', 'Europe/Paris'])),
    ).toBe(END_BEFORE_START);
    // A later local date can still be an earlier instant.
    expect(
      endError(
        ends(['2027-03-12', '23:00', 'Pacific/Honolulu'], ['2027-03-13', '00:00', 'Asia/Tokyo']),
      ),
    ).toBe(END_BEFORE_START);
  });

  it('allows overnight, and compares only dates when one end alone has a zone', () => {
    expect(endError(ends(['2027-03-12', '23:00'], ['2027-03-13', '01:00']))).toBeUndefined();
    expect(endError(ends(['2027-03-12', '23:00', 'UTC'], ['2027-03-12', '01:00']))).toBeUndefined();
    expect(endError(ends(['2027-03-12', '23:00', 'UTC'], ['2027-03-11']))).toBe(END_BEFORE_START);
  });

  it('names the skipped time on its own field and does not order it', () => {
    const errors = validateValues(
      values(ends(['2027-03-29', '10:00', 'UTC'], ['2027-03-28', '01:30', 'Europe/Lisbon'])),
    );
    expect(errors.endTime).toContain('does not exist');
    expect(errors.endDate).toBeUndefined();
  });

  it('leaves the device zone data out of what the server has already accepted', () => {
    const saved = values(ends(['2027-03-28', '01:30', 'Europe/Lisbon'], ['2027-03-29']));
    expect(validateValues(saved, saved)).toEqual({});
    // Another end changed: the untouched one is still not judged, the new one is.
    const moved = {
      ...saved,
      endTime: '01:30',
      endTimeZone: 'Europe/Lisbon',
      endDate: '2027-03-28',
    };
    const errors = validateValues(moved, saved);
    expect(errors.startTime).toBeUndefined();
    expect(errors.endTime).toContain('does not exist');
    // Dates alone need no zone data.
    expect(validateValues({ ...saved, endDate: '2027-03-27' }, saved).endDate).toBe(
      END_BEFORE_START,
    );
  });

  it('shows nothing while something is still half typed', () => {
    const wrong = ends(['2027-03-12', '10:00', 'UTC'], ['2027-03-11', '10:00', 'UTC']);
    expect(liveScheduleErrors(values(wrong))).toEqual({ endDate: END_BEFORE_START });
    for (const partial of [{ endTime: '1' }, { endDate: '2027-03-1' }, { endTimeZone: 'Europ' }]) {
      expect(liveScheduleErrors(values({ ...wrong, ...partial }))).toEqual({});
    }
  });
});

describe('the calendars', () => {
  const range = tripRange({ startDate: '2027-03-12', endDate: '2027-03-18' });

  it('trusts only a real range', () => {
    expect(range).not.toBeNull();
    expect(tripRange(undefined)).toBeNull();
    expect(tripRange({ startDate: '2027-03-18', endDate: '2027-03-12' })).toBeNull();
    expect(tripRange({ startDate: 'x', endDate: '2027-03-12' })).toBeNull();
  });

  it.each([
    ['2027-03-11', true],
    ['2027-03-12', false],
    ['2027-03-18', false],
    ['2027-03-19', true],
    ['2027-03-1', false],
    ['', false],
  ])('says whether %j is outside the trip', (date, outside) => {
    expect(isOutsideTrip(date, range)).toBe(outside);
    expect(isOutsideTrip(date, null)).toBe(false);
  });

  it('starts the end calendar at the start, or two days before between two zoned times', () => {
    expect(earliestEnd(values({}))).toBeNull();
    expect(earliestEnd(values({ startDate: '2027-03-01' }))).toEqual({ y: 2027, m: 3, d: 1 });
    const march = { y: 2027, m: 3, d: 1 };
    // One zone is not enough: the server would compare the dates.
    expect(earliestEnd(values({ startDate: '2027-03-01', endTimeZone: 'UTC' }))).toEqual(march);
    const zoned = {
      startDate: '2027-03-01',
      startTime: '10:00',
      startTimeZone: 'Pacific/Auckland',
      endTime: '09:00',
      endTimeZone: 'Pacific/Honolulu',
    };
    expect(earliestEnd(values(zoned))).toEqual({ y: 2027, m: 2, d: 27 });
    // In one zone the local dates cannot run backwards.
    expect(earliestEnd(values({ ...zoned, endTimeZone: 'Pacific/Auckland' }))).toEqual(march);
  });

  it('does not refuse a saved zone this browser does not know', () => {
    const saved = values({
      title: 'Train',
      startDate: '2027-03-01',
      startTime: '10:00',
      startTimeZone: 'Mars/Olympus_Mons',
    });
    expect(validateValues({ ...saved, title: 'Renamed' }, saved)).toEqual({});
    expect(validateValues(saved).startTimeZone).toBeDefined();
    // The live order check keeps working beside it.
    const backwards = { ...saved, endDate: '2027-02-28' };
    expect(liveScheduleErrors(backwards, saved).endDate).toBe(END_BEFORE_START);
  });
});
