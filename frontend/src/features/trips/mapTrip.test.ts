import type { TripDto } from '@/api/trips';

import { COVER_COLORS, coverColorFor, mapTrip } from './mapTrip';

const dto: TripDto = {
  id: '7c0d5f6e-1c3b-4d1f-9a55-0a1f4a7d2b11',
  name: 'Spring in Lisbon',
  destinationCity: 'Lisbon',
  destinationCountry: 'PT',
  startDate: '2027-03-12',
  endDate: '2027-03-18',
  description: null,
  ownerId: 'u1',
  createdAt: '2026-11-21T10:00:00Z',
  updatedAt: '2026-11-21T10:00:00Z',
};

describe('mapTrip', () => {
  it('maps the API trip to the card model with the country name', () => {
    expect(mapTrip(dto)).toEqual({
      id: dto.id,
      name: 'Spring in Lisbon',
      destinationCity: 'Lisbon',
      countryCode: 'PT',
      country: 'Portugal',
      startDate: '2027-03-12',
      endDate: '2027-03-18',
      coverColor: coverColorFor(dto.id),
    });
  });

  it('falls back to the code for an unknown country', () => {
    expect(mapTrip({ ...dto, destinationCountry: 'QQ' }).country).toBe('QQ');
  });
});

describe('coverColorFor', () => {
  it('is stable for an id and always one of the palette colors', () => {
    expect(coverColorFor('abc')).toBe(coverColorFor('abc'));
    for (let i = 0; i < 50; i++) expect(COVER_COLORS).toContain(coverColorFor(`trip-${i}`));
  });

  it('spreads different ids over several colors', () => {
    const used = new Set(Array.from({ length: 60 }, (_, i) => coverColorFor(`trip-${i}`)));
    expect(used.size).toBeGreaterThan(2);
  });
});
