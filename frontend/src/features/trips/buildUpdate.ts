import type { CreateTripInput, TripDto, UpdateTripInput } from '@/api/trips';

import { countryName, isKnownCountryCode } from './countries';
import type { TripFormInitial } from './TripForm';
import { normalizeDescription, normalizeLine } from './validation';

/** Starting values of the edit form for a trip. The country text is the name the list shows. */
export function tripToFormInitial(
  trip: Pick<
    TripDto,
    'name' | 'destinationCity' | 'destinationCountry' | 'startDate' | 'endDate' | 'description'
  >,
): TripFormInitial {
  const code = trip.destinationCountry.toUpperCase();
  const known = isKnownCountryCode(code);
  return {
    text: {
      name: trip.name,
      destinationCity: trip.destinationCity,
      startDate: trip.startDate,
      endDate: trip.endDate,
      description: trip.description ?? '',
    },
    country: known
      ? { text: countryName(code), code }
      : { text: trip.destinationCountry, code: null },
  };
}

/**
 * The PATCH body for an edit: only what changed, compared after normalising both sides the way
 * the server does. `null` when nothing changed (no request is needed).
 *
 * - Dates travel together: if either one changed, both are sent, so the server always checks the
 *   period the user actually sees (and a conflict is reported on `endDate`, not `startDate`).
 * - A description that was emptied is sent as `null` (the server's "clear it"); an untouched one
 *   is left out.
 * - Nothing else is ever `null`: the form does not let the others be empty.
 *
 * `initial` is the trip the form was opened with; `value` is the validated form (see
 * `validateTripForm`), whose description is absent when blank.
 */
export function buildUpdate(
  initial: Pick<
    TripDto,
    'name' | 'destinationCity' | 'destinationCountry' | 'startDate' | 'endDate' | 'description'
  >,
  value: CreateTripInput,
): UpdateTripInput | null {
  const update: UpdateTripInput = {};
  if (value.name !== normalizeLine(initial.name)) update.name = value.name;
  if (value.destinationCity !== normalizeLine(initial.destinationCity)) {
    update.destinationCity = value.destinationCity;
  }
  if (value.destinationCountry.toUpperCase() !== initial.destinationCountry.toUpperCase()) {
    update.destinationCountry = value.destinationCountry;
  }
  if (value.startDate !== initial.startDate || value.endDate !== initial.endDate) {
    update.startDate = value.startDate;
    update.endDate = value.endDate;
  }
  const before = normalizeDescription(initial.description ?? '');
  const after = value.description ?? '';
  if (after !== before) update.description = after === '' ? null : after;
  return Object.keys(update).length > 0 ? update : null;
}
