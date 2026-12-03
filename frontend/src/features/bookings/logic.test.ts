import type { BookingDto } from '@/api/bookings';
import { ApiError } from '@/api/client';

import {
  buildChanges,
  buildCreate,
  categoryCounts,
  DELETED_LINK,
  durationLabel,
  emptyValues,
  endpointLabel,
  filterBookings,
  groupBookings,
  hasChanges,
  mapServerErrors,
  nightsBetween,
  normalizeUrl,
  openableUrl,
  rebase,
  urlHost,
  validateValues,
  valuesOf,
  zoneProblem,
  type BookingValues,
} from './logic';
import { openExternal } from './externalLink';

jest.mock('@/lib/supabase', () => ({ supabase: { auth: {} } }));

const dto = (extra: Partial<BookingDto> = {}): BookingDto => ({
  id: 'b1',
  category: 'FLIGHT',
  status: 'PLANNED',
  title: 'Flight',
  provider: null,
  confirmationRef: null,
  startDate: null,
  startTime: null,
  startTimeZone: null,
  endDate: null,
  endTime: null,
  endTimeZone: null,
  durationMinutes: null,
  origin: null,
  destination: null,
  locationName: null,
  address: null,
  url: null,
  notes: null,
  activity: null,
  expense: null,
  expenseDeleted: false,
  version: 0,
  canDelete: true,
  createdAt: '',
  updatedAt: '',
  ...extra,
});
const values = (extra: Partial<BookingValues> = {}): BookingValues => ({
  ...emptyValues(),
  title: 'Flight',
  ...extra,
});

describe('links', () => {
  it.each([
    ['https://example.com', 'https://example.com'],
    ['HTTPS://Example.COM/Path?q=1#top', 'https://example.com/Path?q=1#top'],
    ['https://sub.example.co.uk:8443/a%20b', 'https://sub.example.co.uk:8443/a%20b'],
    ['  https://example.com  ', 'https://example.com'],
  ])('accepts %s', (input, stored) => {
    expect(normalizeUrl(input)).toBe(stored);
  });

  it.each([
    ['http://example.com'],
    ['ftp://example.com'],
    ['javascript:alert(1)'],
    ['//example.com'],
    ['example.com'],
    ['https://user:pw@example.com'],
    ['https://user@example.com'],
    ['https://localhost/x'],
    ['https://intranet/x'],
    ['https://127.0.0.1/x'],
    ['https://[::1]/x'],
    ['https://example.com:0/x'],
    ['https://example.com:70000/x'],
    ['https://example.com:ab/x'],
    ['https://-bad.example.com'],
    ['https://exa mple.com'],
    ['https://example.com/a b'],
    ['https://example.com/é'],
    ['https://münchen.de'],
    ['https://example.com/%zz'],
    ['https://example.com/a"b'],
    ['https://example.com/#a#b'],
    ['https://example.com.'],
    ['https://example.123'],
    [`https://example.com/${'a'.repeat(500)}`],
    [''],
  ])('refuses %j', (input) => {
    expect(normalizeUrl(input)).toBeNull();
  });

  it('shows the host, not the address, and only for a link that may be opened', () => {
    expect(urlHost('https://Booking.Example.com:8443/confirm?code=SECRET')).toBe(
      'booking.example.com',
    );
    expect(urlHost('http://example.com')).toBeNull();
    expect(urlHost('javascript:alert(1)')).toBeNull();
    expect(urlHost(null)).toBeNull();
    expect(openableUrl('https://user:x@example.com')).toBeNull();
  });

  it('does not open a link that fails the check, whatever the server stored', () => {
    expect(openExternal('javascript:alert(1)')).toBe(false);
    expect(openExternal(null)).toBe(false);
  });
});

describe('time zones', () => {
  it.each(['UTC', 'Europe/Lisbon', 'America/Argentina/Buenos_Aires', 'Asia/Kolkata'])(
    'accepts %s',
    (zone) => expect(zoneProblem(zone)).toBeNull(),
  );

  it.each([
    ['+02:00'],
    ['UTC+2'],
    ['GMT'],
    ['EST'],
    ['CET'],
    ['Z'],
    ['Etc/GMT+1'],
    ['Etc/UTC'],
    ['SystemV/EST5'],
    ['Lisbon'],
    ['Europe/Nowhere'],
    ['Europe/'],
    [''],
  ])('refuses %j', (zone) => expect(zoneProblem(zone)).not.toBeNull());

  it('says that names are case sensitive, as the server is', () => {
    expect(zoneProblem('europe/lisbon')).toContain('Europe/Lisbon');
    expect(zoneProblem('utc')).not.toBeNull();
  });
});

describe('the rules the server also checks', () => {
  const errorsOf = (extra: Partial<BookingValues>) => validateValues(values(extra));

  it('accepts a booking with only a title and a date-only booking', () => {
    expect(errorsOf({})).toEqual({});
    expect(errorsOf({ startDate: '2027-03-12', endDate: '2027-03-14' })).toEqual({});
  });

  it('needs a title and bounds every text', () => {
    expect(errorsOf({ title: '  ' }).title).toBeTruthy();
    expect(errorsOf({ title: 'x'.repeat(101) }).title).toContain('100');
    expect(errorsOf({ provider: 'x'.repeat(101) }).provider).toContain('100');
    expect(errorsOf({ confirmationRef: 'x'.repeat(65) }).confirmationRef).toContain('64');
    expect(errorsOf({ address: 'x'.repeat(301) }).address).toContain('300');
    expect(errorsOf({ locationName: 'x'.repeat(101) }).locationName).toContain('100');
    expect(errorsOf({ notes: 'x'.repeat(2001) }).notes).toContain('2000');
    expect(errorsOf({ title: 'a\u0000b' }).title).toBeTruthy();
    expect(errorsOf({ notes: 'line one\nline two\ttab' }).notes).toBeUndefined();
    expect(errorsOf({ notes: 'a​b' }).notes).toBeTruthy();
  });

  it('counts code points, not UTF-16 units', () => {
    expect(errorsOf({ title: '\u{1F600}'.repeat(100) }).title).toBeUndefined();
  });

  it('refuses a link that is not https', () => {
    expect(errorsOf({ url: 'http://example.com' }).url).toBeTruthy();
    expect(errorsOf({ url: 'https://example.com' }).url).toBeUndefined();
  });

  it('refuses dates that do not exist or are out of range', () => {
    expect(errorsOf({ startDate: '2027-02-30' }).startDate).toBe('That date does not exist.');
    expect(errorsOf({ startDate: '1899-12-31' }).startDate).toContain('1900');
    expect(errorsOf({ startDate: '2201-01-01' }).startDate).toContain('2200');
    expect(errorsOf({ startDate: '1900-01-01', endDate: '2200-12-31' })).toEqual({});
    expect(errorsOf({ startDate: '12/03/2027' }).startDate).toBeTruthy();
  });

  it('needs a date for a time, a time for a zone, and a start for an end', () => {
    expect(errorsOf({ startTime: '09:00' }).startTime).toBe('A time needs a date.');
    expect(errorsOf({ startDate: '2027-03-12', startTimeZone: 'UTC' }).startTimeZone).toBe(
      'A time zone needs a time.',
    );
    expect(errorsOf({ endDate: '2027-03-12' }).endDate).toBe('An end needs a start date.');
    expect(errorsOf({ endTime: '09:00' }).endTime).toBeTruthy();
    expect(errorsOf({ startDate: '2027-03-12', startTime: '24:00' }).startTime).toBeTruthy();
    expect(errorsOf({ startDate: '2027-03-12', startTime: '9:5' }).startTime).toBeTruthy();
  });

  it('orders by dates, or by local time when both have times and no zones', () => {
    expect(errorsOf({ startDate: '2027-03-12', endDate: '2027-03-11' }).endDate).toBeTruthy();
    expect(
      errorsOf({
        startDate: '2027-03-12',
        startTime: '10:00',
        endDate: '2027-03-12',
        endTime: '09:00',
      }).endDate,
    ).toBeTruthy();
    // One time only: dates decide, so the same day is fine.
    expect(
      errorsOf({ startDate: '2027-03-12', startTime: '10:00', endDate: '2027-03-12' }),
    ).toEqual({});
  });

  it('leaves an arrival that reads earlier to the server when both ends have zones', () => {
    expect(
      errorsOf({
        startDate: '2027-03-12',
        startTime: '20:00',
        startTimeZone: 'Asia/Tokyo',
        endDate: '2027-03-12',
        endTime: '08:00',
        endTimeZone: 'America/New_York',
      }),
    ).toEqual({});
  });

  it('refuses origin and destination on a category without a route', () => {
    const errors = errorsOf({ category: 'ACCOMMODATION', origin: 'A', destination: 'B' });
    expect(errors.origin).toBeTruthy();
    expect(errors.destination).toBeTruthy();
    expect(errorsOf({ category: 'TRAIN', origin: 'A', destination: 'B' })).toEqual({});
  });
});

describe('what is sent', () => {
  it('creates with only what was filled in, trimmed', () => {
    expect(
      buildCreate(values({ title: '  Dinner ', category: 'RESTAURANT', startDate: '2027-03-12' })),
    ).toEqual({
      category: 'RESTAURANT',
      title: 'Dinner',
      status: 'PLANNED',
      startDate: '2027-03-12',
    });
  });

  it('never sends a route for a category without one', () => {
    const input = buildCreate(values({ category: 'RESTAURANT', origin: 'A', destination: 'B' }));
    expect(input).not.toHaveProperty('origin');
    expect(input).not.toHaveProperty('destination');
    expect(buildCreate(values({ category: 'BUS', origin: 'A', destination: 'B' }))).toMatchObject({
      origin: 'A',
      destination: 'B',
    });
  });

  it('sends the links that were chosen, and never the marker of a deleted one', () => {
    expect(buildCreate(values({ activityId: 'a1', expenseId: 'e1' }))).toMatchObject({
      activityId: 'a1',
      expenseId: 'e1',
    });
    expect(buildCreate(values({ expenseId: DELETED_LINK }))).not.toHaveProperty('expenseId');
  });

  it('patches nothing when nothing changed, even if the text only differs by spacing', () => {
    const base = valuesOf(dto({ provider: 'TAP', notes: 'a\nb' }));
    expect(hasChanges(buildChanges(base, { ...base }))).toBe(false);
    expect(hasChanges(buildChanges(base, { ...base, provider: ' TAP ', notes: 'a\r\nb' }))).toBe(
      false,
    );
  });

  it('patches only the fields that changed', () => {
    const base = valuesOf(dto({ provider: 'TAP', startDate: '2027-03-12' }));
    expect(buildChanges(base, { ...base, status: 'BOOKED', title: ' New ' })).toEqual({
      status: 'BOOKED',
      title: 'New',
    });
  });

  it('clears a field with an explicit null, never title, category or status', () => {
    const base = valuesOf(
      dto({ category: 'FLIGHT', origin: 'A', destination: 'B', activity: { id: 'a', title: 'T' } }),
    );
    const changes = buildChanges(base, {
      ...base,
      origin: '',
      destination: '   ',
      activityId: '',
    });
    expect(changes).toEqual({ origin: null, destination: null, activityId: null });
    expect(changes).not.toHaveProperty('title');
    expect(changes).not.toHaveProperty('category');
    expect(changes).not.toHaveProperty('status');
  });

  it('changes the category together with the cleared route', () => {
    const base = valuesOf(dto({ origin: 'A', destination: 'B' }));
    expect(
      buildChanges(base, { ...base, category: 'ACCOMMODATION', origin: '', destination: '' }),
    ).toEqual({ category: 'ACCOMMODATION', origin: null, destination: null });
  });

  it('unlinks a deleted expense with a null, and links another with its id', () => {
    const base = valuesOf(dto({ expenseDeleted: true }));
    expect(base.expenseId).toBe(DELETED_LINK);
    expect(buildChanges(base, { ...base, expenseId: '' })).toEqual({ expenseId: null });
    expect(buildChanges(base, { ...base, expenseId: 'e2' })).toEqual({ expenseId: 'e2' });
    expect(hasChanges(buildChanges(base, base))).toBe(false);
  });
});

describe('a booking changed by someone else', () => {
  it('follows them on a field left alone and keeps what was typed', () => {
    const base = valuesOf(dto({ title: 'Old', provider: 'A' }));
    const theirs = valuesOf(dto({ title: 'Theirs', provider: 'B', version: 1 }));
    const mine = { ...base, title: 'Mine' };
    const merged = rebase(base, mine, theirs);
    expect(merged.values.title).toBe('Mine');
    expect(merged.values.provider).toBe('B');
    expect(merged.typed).toBe(true);
  });

  it('is not a conflict when what was typed is what they wrote', () => {
    const base = valuesOf(dto({ title: 'Old' }));
    const theirs = valuesOf(dto({ title: 'Same', version: 1 }));
    expect(rebase(base, { ...base, title: 'Same' }, theirs).typed).toBe(false);
  });
});

describe('what the server says about fields', () => {
  it('maps a code to a message on a field that is shown', () => {
    const { fields, general } = mapServerErrors([
      { field: 'startTime', code: 'nonexistent_local_time', message: 'x' },
      { field: 'endTime', code: 'ambiguous_local_time', message: 'x' },
      { field: 'endDate', code: 'end_before_start', message: 'x' },
    ]);
    expect(fields.startTime).toContain('does not exist');
    expect(fields.endTime).toContain('twice');
    expect(fields.endDate).toBeTruthy();
    expect(general).toBeNull();
  });

  it('puts what cannot be shown into a general message, without any value', () => {
    const { fields, general } = mapServerErrors(
      [
        { field: 'origin', code: 'not_allowed_for_category', message: 'x' },
        { field: 'somethingNew', code: 'odd', message: 'x' },
      ],
      (field) => field !== 'origin',
    );
    expect(fields).toEqual({});
    expect(general).toContain('Origin');
    expect(general).toContain('The booking');
  });

  it('uses a plain message for a code it does not know', () => {
    expect(mapServerErrors([{ field: 'title', code: 'new_code', message: 'x' }]).fields.title).toBe(
      'This was not accepted.',
    );
  });

  it('does not need a code at all', () => {
    const error = new ApiError('http', 422, 'x', { fieldErrors: [{ field: 'url', message: 'm' }] });
    expect(mapServerErrors(error.fieldErrors).fields.url).toBe('This was not accepted.');
  });
});

describe('showing bookings', () => {
  it('counts nights from the dates alone, only when both exist and are apart', () => {
    expect(nightsBetween('2027-03-12', '2027-03-15')).toBe(3);
    expect(nightsBetween('2027-02-27', '2027-03-01')).toBe(2);
    expect(nightsBetween('2027-03-12', null)).toBeNull();
    expect(nightsBetween(null, '2027-03-12')).toBeNull();
    expect(nightsBetween('2027-03-12', '2027-03-12')).toBeNull();
  });

  it('writes the server minutes as hours and minutes', () => {
    expect(durationLabel(0)).toBe('0 min');
    expect(durationLabel(45)).toBe('45 min');
    expect(durationLabel(120)).toBe('2 h');
    expect(durationLabel(450)).toBe('7 h 30 min');
    expect(durationLabel(1500)).toBe('25 h');
  });

  it('writes an end with as much as exists', () => {
    expect(endpointLabel(null, '10:00', 'UTC')).toBeNull();
    expect(endpointLabel('2027-03-12', null, null)).toBe('Fri 12 Mar 2027');
    expect(endpointLabel('2027-03-12', '10:00', null)).toBe('Fri 12 Mar 2027, 10:00');
    expect(endpointLabel('2027-03-12', '10:00', 'Europe/Lisbon')).toBe(
      'Fri 12 Mar 2027, 10:00 Europe/Lisbon',
    );
  });

  const list = [
    dto({ id: 'a', startDate: '2027-03-14' }),
    dto({ id: 'n1' }),
    dto({ id: 'b', startDate: '2027-03-12' }),
    dto({ id: 'c', startDate: '2027-03-12', category: 'TRAIN', status: 'BOOKED' }),
    dto({ id: 'n2', category: 'BUS' }),
  ];

  it('groups by day, earliest first, the ones without a date last, keeping the order inside', () => {
    const groups = groupBookings(list);
    expect(groups.map((g) => [g.key, g.bookings.map((b) => b.id)])).toEqual([
      ['2027-03-12', ['b', 'c']],
      ['2027-03-14', ['a']],
      [null, ['n1', 'n2']],
    ]);
    expect(groups[2].label).toBe('No date');
  });

  it('filters by category and status together', () => {
    expect(filterBookings(list, 'ALL', 'ALL')).toHaveLength(5);
    expect(filterBookings(list, 'TRAIN', 'ALL').map((b) => b.id)).toEqual(['c']);
    expect(filterBookings(list, 'ALL', 'BOOKED').map((b) => b.id)).toEqual(['c']);
    expect(filterBookings(list, 'TRAIN', 'PLANNED')).toEqual([]);
  });

  it('counts the categories under the chosen status', () => {
    expect(categoryCounts(list, 'ALL')).toMatchObject({ ALL: 5, FLIGHT: 3, TRAIN: 1, BUS: 1 });
    expect(categoryCounts(list, 'BOOKED')).toMatchObject({ ALL: 1, TRAIN: 1 });
    expect(categoryCounts(list, 'CANCELLED').ALL).toBe(0);
  });
});

describe('the server codes for a link that is gone', () => {
  it.each([
    ['activityId', 'activity_not_found', /activity is no longer/],
    ['expenseId', 'expense_not_found', /expense is no longer/],
    ['expenseId', 'expense_deleted', /expense was deleted/],
  ])('%s %s has its own message on the field', (field, code, message) => {
    const { fields, general } = mapServerErrors([{ field, code, message: 'x' }]);
    expect(fields[field as 'activityId' | 'expenseId']).toMatch(message);
    expect(general).toBeNull();
  });
});
