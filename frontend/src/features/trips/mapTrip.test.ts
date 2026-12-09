import type { TripDto } from '@/api/trips';

import { COVER_TONES, coverToneIndex } from './coverTones';
import { COVER_COLORS, coverColorFor, isTripOwner, mapTrip, mapTripDetails } from './mapTrip';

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

  it('never changes for a given id (a trip looks the same on every device and visit)', () => {
    expect(coverColorFor(dto.id)).toBe('#C8E2E3');
    expect(coverColorFor('')).toBe(COVER_COLORS[0x811c9dc5 % COVER_COLORS.length]);
  });
});

describe('cover tones', () => {
  const luminance = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map((i) => {
      const c = parseInt(hex.slice(i, i + 2), 16) / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const saturation = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
    const max = Math.max(r, g, b);
    return max === 0 ? 0 : (max - Math.min(r, g, b)) / max;
  };

  it('are soft: light, low in saturation, and the ink a step deeper than its ground', () => {
    for (const tone of COVER_TONES) {
      expect(luminance(tone.background)).toBeGreaterThan(0.65);
      expect(saturation(tone.background)).toBeLessThan(0.2);
      expect(luminance(tone.ink)).toBeLessThan(luminance(tone.background));
    }
  });

  it('cover teal, blue-grey and sage, each in two tints, with no repeat', () => {
    expect(COVER_TONES).toHaveLength(6);
    expect(new Set(COVER_COLORS).size).toBe(6);
    expect(COVER_COLORS).toEqual(COVER_TONES.map((tone) => tone.background));
  });

  it('are found from the stored color, with a safe fallback', () => {
    expect(coverToneIndex(COVER_TONES[4].background)).toBe(4);
    expect(coverToneIndex('#0E7C86')).toBe(0);
  });
});

describe('mapTrip: member count', () => {
  it('carries the count the list reports, and has none when it does not', () => {
    expect(mapTrip({ ...dto, memberCount: 3 }).memberCount).toBe(3);
    expect(mapTrip(dto)).not.toHaveProperty('memberCount');
  });
});

describe('mapTripDetails: role and member count', () => {
  it('carries the role and member count the server reports', () => {
    expect(mapTripDetails({ ...dto, role: 'MEMBER', memberCount: 3 })).toMatchObject({
      role: 'MEMBER',
      memberCount: 3,
    });
  });

  it('has none of them when the answer has none (or an unknown role)', () => {
    expect(mapTripDetails(dto)).toMatchObject({ role: null, memberCount: null });
    expect(mapTripDetails({ ...dto, role: 'ADMIN' as 'OWNER' })).toMatchObject({ role: null });
  });
});

describe('isTripOwner', () => {
  it('the reported role wins over ownerId', () => {
    expect(isTripOwner({ role: 'MEMBER', ownerId: 'u1' }, 'u1')).toBe(false);
    expect(isTripOwner({ role: 'OWNER', ownerId: 'someone' }, 'u1')).toBe(true);
  });

  it('falls back to ownerId when there is no role', () => {
    expect(isTripOwner({ role: null, ownerId: 'u1' }, 'u1')).toBe(true);
    expect(isTripOwner({ ownerId: 'u1' }, 'u2')).toBe(false);
    expect(isTripOwner({ ownerId: 'u1' }, null)).toBe(false);
  });
});
