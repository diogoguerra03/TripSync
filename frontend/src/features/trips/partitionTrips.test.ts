import { getTripStatus } from './dates';
import { partitionTrips } from './partitionTrips';
import type { Trip } from './types';

const trip = (id: string, startDate: string, endDate: string): Trip => ({
  id,
  name: id,
  destinationCity: id,
  countryCode: 'PT',
  country: 'Portugal',
  startDate,
  endDate,
  coverColor: '#000000',
});

const now = new Date(2027, 5, 15, 12, 0, 0);
const ids = (list: { id: string }[]) => list.map((t) => t.id);

describe('partitionTrips', () => {
  it('returns empty lists for empty input', () => {
    expect(partitionTrips([], now)).toEqual({ active: [], upcoming: [], past: [] });
  });

  it('derives status from the injected now', () => {
    const trips = [trip('a', '2027-07-01', '2027-07-05'), trip('b', '2027-01-01', '2027-01-05')];
    const result = partitionTrips(trips, now);
    expect(result.upcoming[0].status).toBe('upcoming');
    expect(result.past[0].status).toBe('past');
    // Same data, later clock: everything is past.
    const later = partitionTrips(trips, new Date(2028, 0, 1));
    expect(ids(later.upcoming)).toEqual([]);
    expect(ids(later.past)).toHaveLength(2);
  });

  it('sorts upcoming ascending and past descending by start date', () => {
    const trips = [
      trip('u2', '2027-09-01', '2027-09-03'),
      trip('p1', '2026-01-01', '2026-01-03'),
      trip('u1', '2027-07-01', '2027-07-03'),
      trip('p2', '2027-02-01', '2027-02-03'),
    ];
    const result = partitionTrips(trips, now);
    expect(ids(result.upcoming)).toEqual(['u1', 'u2']);
    expect(ids(result.past)).toEqual(['p2', 'p1']);
  });

  it('keeps a trip that ends today in the active group', () => {
    const result = partitionTrips([trip('t', '2027-06-10', '2027-06-15')], now);
    expect(ids(result.active)).toEqual(['t']);
    expect(result.active[0].status).toBe('active');
    expect(result.upcoming).toEqual([]);
    expect(result.past).toEqual([]);
  });

  it('puts an in-progress trip in its own group, apart from those that have not started', () => {
    const result = partitionTrips(
      [
        trip('later', '2027-07-01', '2027-07-05'),
        trip('now', '2027-06-14', '2027-06-20'),
        trip('over', '2027-06-01', '2027-06-14'),
      ],
      now,
    );
    expect(ids(result.active)).toEqual(['now']);
    expect(ids(result.upcoming)).toEqual(['later']);
    expect(ids(result.past)).toEqual(['over']);
  });

  it('draws the day boundaries on calendar days, whatever the time of day', () => {
    const trips = [
      trip('ended-yesterday', '2027-06-10', '2027-06-14'),
      trip('ends-today', '2027-06-10', '2027-06-15'),
      trip('one-day-today', '2027-06-15', '2027-06-15'),
      trip('starts-today', '2027-06-15', '2027-06-20'),
      trip('starts-tomorrow', '2027-06-16', '2027-06-18'),
    ];
    for (const at of [new Date(2027, 5, 15, 0, 0, 0), new Date(2027, 5, 15, 23, 59, 59)]) {
      const result = partitionTrips(trips, at);
      expect(ids(result.active)).toEqual(['ends-today', 'one-day-today', 'starts-today']);
      expect(ids(result.upcoming)).toEqual(['starts-tomorrow']);
      expect(ids(result.past)).toEqual(['ended-yesterday']);
    }
  });

  it('orders the active group by the day it ends, then by the day it began', () => {
    const result = partitionTrips(
      [
        trip('long', '2027-06-01', '2027-06-30'),
        trip('short-late-start', '2027-06-15', '2027-06-16'),
        trip('short-early-start', '2027-06-12', '2027-06-16'),
      ],
      now,
    );
    expect(ids(result.active)).toEqual(['short-early-start', 'short-late-start', 'long']);
  });

  it('says where each trip stands today, and nothing for a past trip', () => {
    const result = partitionTrips(
      [
        trip('a', '2027-06-14', '2027-06-20'),
        trip('b', '2027-06-16', '2027-06-18'),
        trip('c', '2027-07-01', '2027-07-05'),
        trip('d', '2027-06-01', '2027-06-14'),
      ],
      now,
    );
    expect(result.active[0].timing).toBe('Day 2 of 7');
    expect(result.upcoming.map((t) => t.timing)).toEqual(['Starts tomorrow', 'Starts in 16 days']);
    expect(result.past[0].timing).toBeNull();
  });

  it('agrees with getTripStatus for every trip (one definition for cards and the trip page)', () => {
    const trips = [
      trip('a', '2027-06-15', '2027-06-15'),
      trip('b', '2027-06-16', '2027-06-17'),
      trip('c', '2027-06-01', '2027-06-14'),
      trip('d', 'nope', '2027-06-14'),
    ];
    const { active, upcoming, past } = partitionTrips(trips, now);
    [...active, ...upcoming, ...past].forEach((t) =>
      expect(t.status).toBe(getTripStatus(t.startDate, t.endDate, now)),
    );
  });

  it('counts invalid dates and end-before-start as upcoming', () => {
    const result = partitionTrips(
      [
        trip('bad', 'nope', '2020-01-01'),
        trip('nonexistent', '2020-02-31', '2020-03-01'),
        trip('reversed', '2020-03-18', '2020-03-12'),
      ],
      now,
    );
    expect(ids(result.upcoming).sort()).toEqual(['bad', 'nonexistent', 'reversed']);
    expect(result.past).toEqual([]);
    expect(result.upcoming.map((t) => t.timing)).toEqual([null, null, null]);
  });

  it('does not mutate the input', () => {
    const trips = [trip('b', '2027-08-01', '2027-08-02'), trip('a', '2027-07-01', '2027-07-02')];
    partitionTrips(trips, now);
    expect(ids(trips)).toEqual(['b', 'a']);
    expect(trips[0]).not.toHaveProperty('status');
  });
});
