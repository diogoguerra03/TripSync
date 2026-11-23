import type { TripDto } from '@/api/trips';

import { countryName } from './countries';
import type { Trip, TripDetails } from './types';

/**
 * Cover colors, all dark enough for white text (the cover shows the destination's initial).
 * The API has no cover image. Bundled photos of specific places are deliberately not used as a
 * fallback: a trip to Oslo must not show a photo of Kyoto.
 */
export const COVER_COLORS = ['#0E7C86', '#C2410C', '#334E68', '#B45309', '#2F6B4F', '#6D3F8C'];

/** FNV-1a over the id: the same id always gets the same color, on every device. */
export function coverColorFor(id: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) {
    hash ^= id.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return COVER_COLORS[hash % COVER_COLORS.length];
}

export function mapTrip(dto: TripDto): Trip {
  return {
    id: dto.id,
    name: dto.name,
    destinationCity: dto.destinationCity,
    countryCode: dto.destinationCountry,
    country: countryName(dto.destinationCountry),
    startDate: dto.startDate,
    endDate: dto.endDate,
    coverColor: coverColorFor(dto.id),
  };
}

export function mapTripDetails(dto: TripDto): TripDetails {
  return { ...mapTrip(dto), description: dto.description ?? null, ownerId: dto.ownerId };
}
