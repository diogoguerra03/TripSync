import type { PlaceDto } from '@/api/activities';
import { normalizeLine } from '@/features/trips/validation';

/**
 * A map location in a form, with the location text it belongs to (normalised, as it was when the
 * location was set). Keeping the two together is what lets the form show, before saving, what the
 * server would do: a different address drops the location, and typing the old one back restores it.
 */
export type Pin = { place: PlaceDto; name: string; address: string };

type Located = { locationName: string; address: string; pin: Pin | null };

export function pinFor(place: PlaceDto, locationName: string, address: string): Pin {
  return { place, name: normalizeLine(locationName), address: normalizeLine(address) };
}

/**
 * The location these values would have once saved, by the server's rules: none after a change of
 * the normalised address, or when the name it had is gone and no address is left. Renaming keeps
 * it, and a location that never had any text keeps it through everything else.
 */
export function effectivePlace({ locationName, address, pin }: Located): PlaceDto | null {
  if (!pin) return null;
  if (normalizeLine(address) !== pin.address) return null;
  if (pin.name && !normalizeLine(locationName) && !pin.address) return null;
  return pin.place;
}

const degrees = (value: number) => Math.round(value * 1e6) / 1e6 + 0;

/** Equal as the server would store them (coordinates to six decimals), whatever the objects are. */
export function samePlace(a: PlaceDto | null, b: PlaceDto | null): boolean {
  if (a === null || b === null) return a === b;
  return (
    degrees(a.latitude) === degrees(b.latitude) &&
    degrees(a.longitude) === degrees(b.longitude) &&
    a.source === b.source &&
    a.placeId === b.placeId &&
    a.attribution === b.attribution
  );
}
