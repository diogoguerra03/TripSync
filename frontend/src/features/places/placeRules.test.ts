import type { PlaceDto } from '@/api/activities';
import { ApiError } from '@/api/client';
import type { PlaceSuggestionDto } from '@/api/places';

import { placeArea, placeKind } from './labels';
import { effectivePlace, pinFor, samePlace } from './pin';
import { savedCredits } from './PlaceAttribution';
import { describeSearchFailure, isSearchable, normalizeQuery } from './usePlaceSearch';

jest.mock('@/lib/supabase', () => ({ supabase: { auth: {} } }));

const place: PlaceDto = {
  latitude: 38.691586,
  longitude: -9.215929,
  source: 'GEOAPIFY',
  placeId: 'p1',
  attribution: 'GeoNames (CC BY 4.0)',
};

describe('effectivePlace follows the server rules', () => {
  const pin = pinFor(place, ' Tower ', 'Av. Brasilia ');
  const at = (locationName: string, address: string) =>
    effectivePlace({ locationName, address, pin });

  it.each([
    ['as chosen', 'Tower', 'Av. Brasilia', true],
    ['an equivalent address', 'Tower', ' Av. Brasilia  ', true],
    ['renamed', 'Meet here', 'Av. Brasilia', true],
    ['the name removed, the address kept', '', 'Av. Brasilia', true],
    ['another address', 'Tower', 'Rua Augusta', false],
    ['another case', 'Tower', 'AV. BRASILIA', false],
    ['the address removed', 'Tower', '', false],
  ])('%s', (_what, name, address, kept) => {
    expect(at(name, address)).toBe(kept ? place : null);
  });

  it('drops a pin whose only text was the name, once that is gone', () => {
    const named = pinFor(place, 'Tower', '');
    expect(effectivePlace({ locationName: '  ', address: '', pin: named })).toBeNull();
    expect(effectivePlace({ locationName: 'Other', address: '', pin: named })).toBe(place);
  });

  it('keeps a pin that never had any text', () => {
    const textless = pinFor(place, '', '');
    expect(effectivePlace({ locationName: '', address: '', pin: textless })).toBe(place);
    expect(effectivePlace({ locationName: 'Now named', address: '', pin: textless })).toBe(place);
  });
});

describe('samePlace', () => {
  it('compares values to six decimals, not objects', () => {
    expect(samePlace(place, { ...place, latitude: 38.6915860001 })).toBe(true);
    expect(samePlace({ ...place, longitude: -0 }, { ...place, longitude: 0 })).toBe(true);
    expect(samePlace(null, null)).toBe(true);
  });

  it.each<[string, Partial<PlaceDto>]>([
    ['latitude', { latitude: 38.691587 }],
    ['longitude', { longitude: -9.2 }],
    ['id', { placeId: null }],
    ['attribution', { attribution: null }],
  ])('sees another %s', (_what, over) => {
    expect(samePlace(place, { ...place, ...over })).toBe(false);
    expect(samePlace(place, null)).toBe(false);
  });
});

describe('result labels', () => {
  const result = (over: Partial<PlaceSuggestionDto>): PlaceSuggestionDto => ({
    name: 'x',
    address: null,
    category: null,
    resultType: null,
    city: null,
    country: null,
    place,
    ...over,
  });

  it('names a category by its start, then the kind of result, and never shows a code', () => {
    expect(placeKind(result({ category: 'tourism.sights.fort' })).label).toBe('Sight');
    expect(placeKind(result({ category: 'catering.cafe' })).label).toBe('Café');
    expect(placeKind(result({ category: 'catering.ice_cream' })).label).toBe('Food and drink');
    expect(placeKind(result({ category: 'tourismx' })).label).toBeNull();
    expect(placeKind(result({ category: 'odd.thing', resultType: 'street' })).label).toBe('Street');
    expect(placeKind(result({ category: 'odd.thing', resultType: 'odd' }))).toEqual({
      label: null,
      icon: 'location-outline',
    });
  });

  it('adds the city and country only where the address does not say them', () => {
    const lisbon = { city: 'Lisbon', country: 'Portugal' };
    expect(placeArea(result(lisbon))).toBe('Lisbon, Portugal');
    expect(placeArea(result({ ...lisbon, address: 'Rua 1, Lisbon, Portugal' }))).toBeNull();
    expect(placeArea(result({ ...lisbon, address: 'Rua 1, lisbon' }))).toBe('Portugal');
    expect(placeArea(result({}))).toBeNull();
  });
});

describe('savedCredits', () => {
  const texts = (stored: (string | null)[]) => savedCredits(stored).map((c) => [c.text, c.url]);
  const geoapify = ['Powered by Geoapify', 'https://www.geoapify.com/'];
  const osm = 'https://www.openstreetmap.org/copyright';

  it('always credits the provider and OpenStreetMap', () => {
    expect(texts([null])).toEqual([geoapify, ['© OpenStreetMap contributors', osm]]);
  });

  it('shows every stored text once, linking only the known sources', () => {
    const stored = '© OpenStreetMap contributors (Open Database License)';
    expect(texts([stored, 'GeoNames (CC BY 4.0)', stored, 'Some <b>Source</b>'])).toEqual([
      geoapify,
      [stored, osm],
      ['GeoNames (CC BY 4.0)', 'https://www.geonames.org/'],
      ['Some <b>Source</b>', undefined],
    ]);
  });

  it('credits places that are all from Wikidata with Wikidata only, linked to wikidata.org', () => {
    expect(texts(['Wikidata (CC0 1.0)', 'Wikidata (CC0 1.0)'])).toEqual([
      ['Wikidata (CC0 1.0)', 'https://www.wikidata.org/'],
    ]);
  });

  it('keeps the provider credits when any saved place may be from the provider', () => {
    expect(texts(['Wikidata (CC0 1.0)', null])).toEqual([
      geoapify,
      ['© OpenStreetMap contributors', osm],
      ['Wikidata (CC0 1.0)', 'https://www.wikidata.org/'],
    ]);
    expect(texts(['Wikidata (CC0 1.0)', 'GeoNames (CC BY 4.0)'])).toEqual([
      geoapify,
      ['© OpenStreetMap contributors', osm],
      ['Wikidata (CC0 1.0)', 'https://www.wikidata.org/'],
      ['GeoNames (CC BY 4.0)', 'https://www.geonames.org/'],
    ]);
  });
});

describe('search text and failures', () => {
  it('reads a query as the server does', () => {
    expect(normalizeQuery('  Torre  de   Belém ')).toBe('Torre de Belém');
    expect([isSearchable('ab'), isSearchable('abc'), isSearchable('😀😀')]).toEqual([
      false,
      true,
      false,
    ]);
    expect([isSearchable('x'.repeat(100)), isSearchable('x'.repeat(101))]).toEqual([true, false]);
  });

  const http = (status: number, code?: string, retryAfterSeconds?: number) =>
    new ApiError('http', status, 'server words', {
      code,
      retryAfterSeconds,
      detail: 'server words',
    });

  it.each<[string, unknown, RegExp, boolean]>([
    ['throttled', http(429, 'place_search_throttled', 30), /Try again in 30 seconds/, true],
    ['long throttle', http(429, 'place_search_throttled', 4000), /Try again later/, true],
    ['busy', http(503, 'place_search_busy', 1), /busy/, true],
    ['quota', http(503, 'place_search_quota_exhausted', 999), /today's limit/, false],
    ['unavailable', http(503, 'place_search_unavailable'), /unavailable/, true],
    ['offline', new ApiError('network', 0, 'x'), /Check your connection/, true],
    ['timeout', new ApiError('timeout', 0, 'x'), /Check your connection/, true],
    ['bad text', http(400), /can't be searched/, false],
    ['anything else', http(500), /unavailable/, true],
  ])('describes %s in its own words', (_what, error, message, canRetry) => {
    const failure = describeSearchFailure(error);
    expect(failure.message).toMatch(message);
    expect(failure.message).not.toContain('server words');
    expect(failure.canRetry).toBe(canRetry);
  });
});
