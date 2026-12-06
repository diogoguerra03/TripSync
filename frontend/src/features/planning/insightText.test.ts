import type { ActivityDto } from '@/api/activities';
import type { BookingDto } from '@/api/bookings';
import { INSIGHT_SEVERITY, type InsightCode, type InsightDto } from '@/api/insights';

import {
  describeInsight,
  groupInsights,
  insightTotals,
  insightSummary,
  pairOf,
} from './insightText';

jest.mock('@/lib/supabase', () => ({ supabase: { auth: {} } }));

const days = ['2099-03-12', '2099-03-13', '2099-03-14'];
const one = (code: InsightCode, over: object = {}): InsightDto =>
  ({
    code,
    severity: INSIGHT_SEVERITY[code],
    date: null,
    dates: [],
    activityIds: [],
    bookingIds: [],
    details: null,
    ...over,
  }) as InsightDto;

const activities = new Map(
  ['a', 'b'].map((id) => [id, { id, title: id.toUpperCase() } as ActivityDto]),
);
const bookings = new Map([['h', { id: 'h', title: 'Hotel' } as BookingDto]]);
const say = (insight: InsightDto) => describeInsight(insight, { activities, bookings });

it.each<[InsightDto, string, string, string | null]>([
  [
    one('BUDGET_EXCEEDED', {
      details: { currency: 'JPY', budgetMinor: 1000, spentMinor: 1500, overByMinor: 500 },
    }),
    'Over budget by ¥500',
    'Spent ¥1,500 of ¥1,000.',
    null,
  ],
  [
    one('ACTIVITY_OUTSIDE_TRIP_DATES', { date: '2099-03-20', activityIds: ['a'] }),
    '“A” is outside the trip dates',
    'Planned on Fri 20 Mar 2099.',
    'a',
  ],
  [
    one('CANCELLED_BOOKING_FOR_PLANNED_ACTIVITY', { activityIds: ['a'], bookingIds: ['h'] }),
    'Booking “Hotel” is cancelled',
    '“A” is still planned.',
    'a',
  ],
  [
    one('BOOKING_DATE_MISMATCH', {
      date: '2099-03-12',
      activityIds: ['a'],
      bookingIds: ['h'],
      details: {
        activityDate: '2099-03-12',
        bookingStartDate: '2099-03-13',
        bookingEndDate: '2099-03-14',
      },
    }),
    '“A” and its booking have different dates',
    'Activity on 12 Mar; booking “Hotel” on 13 Mar to 14 Mar.',
    'a',
  ],
  [
    one('OVERLAPPING_ACTIVITIES', {
      date: '2099-03-12',
      activityIds: ['a', 'b'],
      details: {
        firstEndsAt: '2099-03-12T11:30:00',
        secondStartsAt: '2099-03-12T10:00:00',
        overlapMinutes: 90,
      },
    }),
    '1 h 30 min overlap',
    '“A” ends at 11:30; “B” starts at 10:00.',
    'b',
  ],
  [
    one('NIGHTS_WITHOUT_ACCOMMODATION', { dates: days }),
    'No accommodation booking for 3 nights',
    '12 Mar, 13 Mar and 14 Mar. Fine if it is arranged elsewhere.',
    null,
  ],
  [
    one('EMPTY_DAYS', { dates: [...days, '2099-03-15', '2099-03-16', '2099-03-17'] }),
    'Nothing planned on 6 days',
    '12 Mar, 13 Mar, 14 Mar, 15 Mar and 2 more. Free days are fine too.',
    null,
  ],
  [
    one('ACTIVITIES_WITHOUT_LOCATION', { date: days[0], activityIds: ['a', 'b'] }),
    '2 activities have no location',
    '“A” and “B”.',
    null,
  ],
  [
    one('LONG_DISTANCE_BETWEEN_ACTIVITIES', {
      date: days[0],
      activityIds: ['a', 'b'],
      details: { distanceMeters: 35200, thresholdMeters: 30000, basis: 'STRAIGHT_LINE' },
    }),
    'About 35.2 km between two activities',
    '“A” to “B”, in a straight line.',
    'b',
  ],
])('words %#', (insight, title, detail, open) => {
  expect(say(insight)).toEqual({ title, detail, open });
});

it('never invents a record that is not there', () => {
  const insight = one('CANCELLED_BOOKING_FOR_PLANNED_ACTIVITY', {
    activityIds: ['zz'],
    bookingIds: ['zz'],
  });
  expect(say(insight)).toEqual({
    title: 'A booking no longer listed is cancelled',
    detail: 'An activity no longer listed is still planned.',
    open: null,
  });
  // Bookings not read (yet, or at all): said no more than known.
  expect(describeInsight(insight, { activities, bookings: undefined }).title).toBe(
    'A booking is cancelled',
  );
});

it('sorts into the day, the trip and the other days, warnings first', () => {
  const nights = one('NIGHTS_WITHOUT_ACCOMMODATION', { dates: days });
  const budget = one('BUDGET_EXCEEDED');
  const outside = one('ACTIVITY_OUTSIDE_TRIP_DATES', { date: '2099-04-01', activityIds: ['a'] });
  const here = one('ACTIVITIES_WITHOUT_LOCATION', { date: days[0], activityIds: ['a'] });
  const clash = one('OVERLAPPING_ACTIVITIES', { date: days[0], activityIds: ['a', 'b'] });
  const there = one('ACTIVITIES_WITHOUT_LOCATION', { date: days[2], activityIds: ['b'] });
  const mismatch = one('BOOKING_DATE_MISMATCH', { date: days[1], activityIds: ['b'] });

  const groups = groupInsights(
    [nights, budget, outside, here, clash, there, mismatch],
    days[0],
    days,
    new Set(),
  );
  expect(groups.day).toEqual([clash, here]);
  // A date the day picker cannot show belongs to the trip.
  expect(groups.trip).toEqual([budget, outside, nights]);
  expect(groups.others).toEqual([
    { date: days[1], warnings: 1, suggestions: 0 },
    { date: days[2], warnings: 0, suggestions: 1 },
  ]);
  expect(insightTotals(groups)).toEqual({ warnings: 4, suggestions: 3 });
  expect(insightSummary(groups)).toBe(
    'This day: 1 warning, 1 suggestion · Trip: 2 warnings, 1 suggestion · Other days: 1 warning, 1 suggestion',
  );
  expect(groupInsights([clash], days[0], days, new Set([pairOf('a', 'b')])).day).toEqual([]);
});
