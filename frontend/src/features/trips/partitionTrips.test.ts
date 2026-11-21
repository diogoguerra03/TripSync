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
    expect(partitionTrips([], now)).toEqual({ upcoming: [], past: [] });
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

  it('keeps a trip that ends today upcoming', () => {
    const result = partitionTrips([trip('t', '2027-06-10', '2027-06-15')], now);
    expect(ids(result.upcoming)).toEqual(['t']);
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
  });

  it('does not mutate the input', () => {
    const trips = [trip('b', '2027-08-01', '2027-08-02'), trip('a', '2027-07-01', '2027-07-02')];
    partitionTrips(trips, now);
    expect(ids(trips)).toEqual(['b', 'a']);
    expect(trips[0]).not.toHaveProperty('status');
  });
});
