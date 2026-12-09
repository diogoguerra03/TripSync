import type { TripDto } from '@/api/trips';

import { countryName } from './countries';
import { COVER_TONES } from './coverTones';
import type { Trip, TripDetails } from './types';

/**
 * Cover colors: the soft backgrounds of `COVER_TONES` (teal, blue-grey and sage). Shown, with a quiet
 * route drawn on it, for a trip without a cover photograph or whose photograph does not load.
 * Bundled photos of specific places are deliberately not used as a fallback: a trip to Oslo must
 * not show a photo of Kyoto.
 */
export const COVER_COLORS = COVER_TONES.map((tone) => tone.background);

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
    ...(dto.cover ? { cover: dto.cover } : null),
    ...(typeof dto.memberCount === 'number' ? { memberCount: dto.memberCount } : null),
  };
}

export function mapTripDetails(dto: TripDto): TripDetails {
  return {
    ...mapTrip(dto),
    description: dto.description ?? null,
    ownerId: dto.ownerId,
    role: dto.role === 'OWNER' || dto.role === 'MEMBER' ? dto.role : null,
    memberCount: typeof dto.memberCount === 'number' ? dto.memberCount : null,
    coverUnreadable: dto.coverUnreadable === true,
  };
}

/**
 * Whether the signed-in user owns the trip: the role the server reports for this account, and only
 * when the answer carries none, `ownerId`. Cosmetic: the server authorizes every request.
 */
export function isTripOwner(
  trip: { role?: 'OWNER' | 'MEMBER' | null; ownerId: string },
  userId: string | null,
): boolean {
  if (trip.role === 'OWNER' || trip.role === 'MEMBER') return trip.role === 'OWNER';
  return userId !== null && trip.ownerId === userId;
}
