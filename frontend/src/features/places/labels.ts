import type { ComponentProps } from 'react';

import type { PlaceSuggestionDto } from '@/api/places';
import type { Icon } from '@/components/Icon';
import { normalizeLine } from '@/features/trips/validation';

type IconName = ComponentProps<typeof Icon>['name'];
type Kind = { label: string | null; icon: IconName };

/** The provider's dotted categories, by their start; the more specific line first. */
const CATEGORIES: [string, string, IconName][] = [
  ['tourism.sights', 'Sight', 'camera-outline'],
  ['tourism.attraction', 'Attraction', 'camera-outline'],
  ['tourism', 'Tourism', 'camera-outline'],
  ['entertainment.museum', 'Museum', 'business-outline'],
  ['entertainment', 'Entertainment', 'ticket-outline'],
  ['catering.cafe', 'Café', 'cafe-outline'],
  ['catering.restaurant', 'Restaurant', 'restaurant-outline'],
  ['catering.bar', 'Bar', 'wine-outline'],
  ['catering.pub', 'Bar', 'wine-outline'],
  ['catering', 'Food and drink', 'restaurant-outline'],
  ['accommodation.hotel', 'Hotel', 'bed-outline'],
  ['accommodation', 'Accommodation', 'bed-outline'],
  ['commercial', 'Shop', 'bag-outline'],
  ['leisure.park', 'Park', 'leaf-outline'],
  ['leisure', 'Leisure', 'leaf-outline'],
  ['natural', 'Nature', 'leaf-outline'],
  ['beach', 'Beach', 'sunny-outline'],
  ['airport', 'Airport', 'airplane-outline'],
  ['public_transport', 'Public transport', 'bus-outline'],
  ['religion', 'Place of worship', 'business-outline'],
  ['heritage', 'Heritage site', 'business-outline'],
  ['building', 'Building', 'business-outline'],
  ['administrative', 'Area', 'map-outline'],
];

/** When there is no category (often), what kind of result it is. */
const RESULT_TYPES: Record<string, string> = {
  amenity: 'Place',
  building: 'Building',
  street: 'Street',
  suburb: 'District',
  district: 'District',
  postcode: 'Postal code area',
  city: 'City',
  county: 'County',
  state: 'Region',
  country: 'Country',
};

/** What to call a result and which icon it gets. A code with no label is never shown. */
export function placeKind({ category, resultType }: PlaceSuggestionDto): Kind {
  const match = CATEGORIES.find(
    ([start]) => category === start || category?.startsWith(`${start}.`),
  );
  if (match) return { label: match[1], icon: match[2] };
  return { label: RESULT_TYPES[resultType ?? ''] ?? null, icon: 'location-outline' };
}

/** The city and country, where the address does not already say them. */
export function placeArea({ address, city, country }: PlaceSuggestionDto): string | null {
  const said = normalizeLine(address ?? '').toLocaleLowerCase();
  const missing = [city, country].filter(
    (part): part is string => !!part && !said.includes(part.toLocaleLowerCase()),
  );
  return missing.length > 0 ? missing.join(', ') : null;
}
