import type { BookingDto } from '@/api/bookings';

import { bookingWhen, zoneCity } from './when';

jest.mock('@/lib/supabase', () => ({ supabase: { auth: {} } }));

const booking = (extra: Partial<BookingDto>): BookingDto => ({
  id: 'b',
  category: 'FLIGHT',
  status: 'BOOKED',
  title: 'T',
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
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
  ...extra,
});

describe('when a booking happens, as a card says it', () => {
  it('names a zone by its city', () => {
    expect(zoneCity('America/New_York')).toBe('New York');
    expect(zoneCity('America/Argentina/Buenos_Aires')).toBe('Buenos Aires');
    expect(zoneCity('UTC')).toBe('UTC');
    expect(zoneCity('US/Eastern')).toBe('US/Eastern');
  });

  it('says an overnight flight with +1 day, both zones once, and everything when spoken', () => {
    const when = bookingWhen(
      booking({
        startDate: '2027-06-01',
        startTime: '22:30',
        startTimeZone: 'Europe/Lisbon',
        endDate: '2027-06-02',
        endTime: '17:45',
        endTimeZone: 'Asia/Tokyo',
        durationMinutes: 675,
      }),
    );
    expect(when.times).toEqual({
      text: '22:30 → 17:45 +1 day',
      spoken:
        'Departs Tue 1 Jun 2027, 22:30 Europe/Lisbon; Arrives Wed 2 Jun 2027, 17:45 Asia/Tokyo',
    });
    expect(when.zones).toBe('Lisbon time → Tokyo time');
    expect(when.duration?.text).toBe('11 h 15 min');
    expect(when.zoneDetail).toEqual([
      { label: 'Departure time zone', zone: 'Europe/Lisbon' },
      { label: 'Arrival time zone', zone: 'Asia/Tokyo' },
    ]);
  });

  it('says a landing that reads earlier across the date line as it is', () => {
    const when = bookingWhen(
      booking({
        startDate: '2027-06-14',
        startTime: '21:00',
        startTimeZone: 'Pacific/Auckland',
        endDate: '2027-06-13',
        endTime: '07:30',
        endTimeZone: 'Pacific/Honolulu',
      }),
    );
    expect(when.times?.text).toBe('21:00 → 07:30 −1 day');
    expect(when.times?.spoken).toContain('Arrives Sun 13 Jun 2027, 07:30 Pacific/Honolulu');
  });

  it('keeps the exact local times of a night that the clocks go back in', () => {
    const when = bookingWhen(
      booking({
        category: 'TRAIN',
        startDate: '2027-04-03',
        startTime: '22:00',
        startTimeZone: 'America/Santiago',
        endDate: '2027-04-04',
        endTime: '07:00',
        endTimeZone: 'America/Santiago',
        durationMinutes: 600,
      }),
    );
    expect(when.times?.text).toBe('22:00 → 07:00 +1 day');
    expect(when.zones).toBe('Santiago time');
    expect(when.zoneDetail).toEqual([{ label: 'Time zone', zone: 'America/Santiago' }]);
    expect(when.duration?.text).toBe('10 h');
  });

  it('says a stay by check-in, check-out day and nights, never the start date again', () => {
    const when = bookingWhen(
      booking({
        category: 'ACCOMMODATION',
        startDate: '2027-01-11',
        startTime: '15:00',
        startTimeZone: 'Europe/Lisbon',
        endDate: '2027-01-14',
        endTime: '11:00',
        endTimeZone: 'Europe/Lisbon',
      }),
    );
    expect(when.times?.text).toBe('Check-in 15:00 · Check-out Thu 14 Jan, 11:00');
    expect(when.nights?.text).toBe('3 nights');
    expect(when.zones).toBe('Lisbon time');
  });

  it('adds the year only when the end is in another one', () => {
    const when = bookingWhen(
      booking({ category: 'ACCOMMODATION', startDate: '2027-12-30', endDate: '2028-01-02' }),
    );
    expect(when.times?.text).toBe('Check-out Sun 2 Jan 2028');
    expect(when.zones).toBeNull();
  });

  it('gives a long journey its end date rather than a count of days', () => {
    const when = bookingWhen(
      booking({
        category: 'TRAIN',
        startDate: '2027-06-01',
        startTime: '08:00',
        endDate: '2027-06-05',
        endTime: '20:00',
      }),
    );
    expect(when.times?.text).toBe('08:00 → Sat 5 Jun, 20:00');
  });

  it('says a same-day reservation as a span, and a lone time as it is', () => {
    expect(
      bookingWhen(
        booking({
          category: 'RESTAURANT',
          startDate: '2027-06-07',
          startTime: '19:00',
          endDate: '2027-06-07',
          endTime: '21:30',
        }),
      ).times?.text,
    ).toBe('19:00–21:30');
    expect(
      bookingWhen(booking({ category: 'ACTIVITY', startDate: '2027-06-07', startTime: '10:00' }))
        .times?.text,
    ).toBe('10:00');
  });

  it('says nothing about time for a date alone: the heading has the date', () => {
    const when = bookingWhen(booking({ category: 'BUS', startDate: '2027-06-11' }));
    expect(when.times).toBeNull();
    expect(when.zones).toBeNull();
    expect(bookingWhen(booking({})).times).toBeNull();
  });

  it('says which end a lone zone belongs to', () => {
    const when = bookingWhen(
      booking({
        startDate: '2027-03-12',
        startTime: '09:00',
        startTimeZone: 'UTC',
        endDate: '2027-03-12',
        endTime: '12:00',
      }),
    );
    expect(when.zones).toBe('Departure: UTC');
    expect(when.zoneDetail).toEqual([{ label: 'Departure time zone', zone: 'UTC' }]);
  });

  it('counts days up to two on a journey, and gives the date beyond', () => {
    const journey = (endDate: string) =>
      bookingWhen(
        booking({
          category: 'BUS',
          startDate: '2027-06-01',
          startTime: '20:00',
          endDate,
          endTime: '06:00',
        }),
      ).times?.text;
    expect(journey('2027-06-03')).toBe('20:00 → 06:00 +2 days');
    expect(journey('2027-06-04')).toBe('20:00 → Fri 4 Jun, 06:00');
  });

  it('says an arrival without a departure time by its own word', () => {
    expect(
      bookingWhen(
        booking({
          startDate: '2027-06-01',
          endDate: '2027-06-02',
          endTime: '17:45',
          endTimeZone: 'Asia/Tokyo',
        }),
      ).times,
    ).toEqual({
      text: 'Arrives 17:45 +1 day',
      spoken: 'Departs Tue 1 Jun 2027; Arrives Wed 2 Jun 2027, 17:45 Asia/Tokyo',
    });
  });

  it('says a car rental by pick-up and return, with the return day', () => {
    expect(
      bookingWhen(
        booking({
          category: 'CAR_RENTAL',
          startDate: '2027-06-08',
          startTime: '09:00',
          endDate: '2027-06-11',
          endTime: '18:00',
        }),
      ).times?.text,
    ).toBe('Pick-up 09:00 · Return Fri 11 Jun, 18:00');
  });
});
