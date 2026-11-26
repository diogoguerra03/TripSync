import type { CreateTripInput } from '@/api/trips';
import type { FieldError } from '@/api/client';

import { isKnownCountryCode } from './countries';
import { compareParts, daysBetween, parseIsoParts } from './dates';

export const TRIP_NAME_MAX = 100;
export const DESCRIPTION_MAX = 2000;
export const MIN_YEAR = 2000;
export const MAX_YEAR = 2100;
/** The server allows `endDate - startDate` of at most this many days. */
export const MAX_SPAN_DAYS = 365;

export type TripField =
  'name' | 'destinationCity' | 'destinationCountry' | 'startDate' | 'endDate' | 'description';

export type TripFormValues = {
  name: string;
  destinationCity: string;
  /** Resolved ISO code, or null while no country has been chosen from the list. */
  destinationCountry: string | null;
  startDate: string;
  endDate: string;
  description: string;
};

export type TripFormErrors = Partial<Record<TripField, string>>;

/** Field labels as shown in the form; also used to turn server messages into sentences. */
export const FIELD_LABELS: Record<TripField, string> = {
  name: 'Trip name',
  destinationCity: 'Destination city',
  destinationCountry: 'Destination country',
  startDate: 'Start date',
  endDate: 'End date',
  description: 'Description',
};

export const NOT_ALLOWED_MESSAGE = 'Remove characters that are not allowed.';

/** Code points, not UTF-16 units: an emoji counts as one. */
export function codePointLength(text: string): number {
  return Array.from(text).length;
}

/** Same as the backend: every Unicode space separator becomes a plain space, ends are trimmed. */
export function normalizeLine(raw: string): string {
  return raw.replace(/\p{Zs}/gu, ' ').trim();
}

/**
 * Same as the backend: CRLF and CR become LF, space separators become plain spaces, ends are
 * trimmed. Blank means "no description".
 */
export function normalizeDescription(raw: string): string {
  return raw
    .replace(/\r\n?/g, '\n')
    .replace(/\p{Zs}/gu, ' ')
    .trim();
}

// Control (except newline and tab in the description) and format characters (zero-width, bidi,
// BOM, soft hyphen...). The server rejects these too and stays the authority on the finer rules.
const LINE_FORBIDDEN = /[\p{Cc}\p{Cf}]/u;
const DESCRIPTION_FORBIDDEN = /[^\P{Cc}\n\t]|\p{Cf}/u;
const VISIBLE = /[\p{L}\p{N}\p{P}\p{S}]/u;

/** Whether a normalised one-line text has only allowed characters, at least one of them visible. */
export function isAllowedLine(text: string): boolean {
  return !LINE_FORBIDDEN.test(text) && VISIBLE.test(text);
}

/** The same for a normalised multi-line text (newline and tab are fine). */
export function isAllowedMultiline(text: string): boolean {
  return !DESCRIPTION_FORBIDDEN.test(text);
}

function checkLine(raw: string, emptyMessage: string): string | null {
  const text = normalizeLine(raw);
  if (!text) return emptyMessage;
  if (codePointLength(text) > TRIP_NAME_MAX) return `Use at most ${TRIP_NAME_MAX} characters.`;
  if (LINE_FORBIDDEN.test(text) || !VISIBLE.test(text)) return NOT_ALLOWED_MESSAGE;
  return null;
}

export function validateName(raw: string): string | null {
  return checkLine(raw, 'Enter a trip name.');
}

export function validateCity(raw: string): string | null {
  return checkLine(raw, 'Enter a destination city.');
}

export function validateCountry(code: string | null): string | null {
  return code && isKnownCountryCode(code) ? null : 'Choose a country from the list.';
}

export function validateDescription(raw: string): string | null {
  const text = normalizeDescription(raw);
  if (codePointLength(text) > DESCRIPTION_MAX) return `Use at most ${DESCRIPTION_MAX} characters.`;
  if (DESCRIPTION_FORBIDDEN.test(text)) return NOT_ALLOWED_MESSAGE;
  return null;
}

/** One date on its own: required, strict `YYYY-MM-DD`, existing, and inside the allowed years. */
export function validateDate(raw: string, which: 'start' | 'end'): string | null {
  const text = raw.trim();
  if (!text) return `Enter ${which === 'start' ? 'a start' : 'an end'} date (YYYY-MM-DD).`;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return 'Use the format YYYY-MM-DD.';
  const parts = parseIsoParts(text);
  if (!parts) return 'That date does not exist.';
  if (parts.y < MIN_YEAR || parts.y > MAX_YEAR) {
    return `Use a year between ${MIN_YEAR} and ${MAX_YEAR}.`;
  }
  return null;
}

/** The rules that need both dates; only meaningful when each is valid on its own. */
export function validateDateRange(startIso: string, endIso: string): string | null {
  const start = parseIsoParts(startIso.trim());
  const end = parseIsoParts(endIso.trim());
  if (!start || !end) return null;
  if (compareParts(end, start) < 0) return 'The end date cannot be before the start date.';
  if (daysBetween(start, end) > MAX_SPAN_DAYS) {
    return `The end date must be within ${MAX_SPAN_DAYS} days of the start date.`;
  }
  return null;
}

/** Message for a single field, using the current values (used for re-validation on edit/blur). */
export function validateField(field: TripField, values: TripFormValues): string | null {
  switch (field) {
    case 'name':
      return validateName(values.name);
    case 'destinationCity':
      return validateCity(values.destinationCity);
    case 'destinationCountry':
      return validateCountry(values.destinationCountry);
    case 'startDate':
      return validateDate(values.startDate, 'start');
    case 'endDate':
      return (
        validateDate(values.endDate, 'end') ?? validateDateRange(values.startDate, values.endDate)
      );
    case 'description':
      return validateDescription(values.description);
  }
}

export const TRIP_FIELDS: TripField[] = [
  'name',
  'destinationCity',
  'destinationCountry',
  'startDate',
  'endDate',
  'description',
];

/**
 * Validates the whole form. On success `value` is the request body: normalised text, the country
 * code, the dates as typed (already strict `YYYY-MM-DD`), and no `description` when it is blank.
 */
export function validateTripForm(raw: TripFormValues): {
  errors: TripFormErrors;
  value?: CreateTripInput;
} {
  const errors: TripFormErrors = {};
  for (const field of TRIP_FIELDS) {
    const message = validateField(field, raw);
    if (message) errors[field] = message;
  }
  if (Object.keys(errors).length > 0) return { errors };

  const description = normalizeDescription(raw.description);
  const value: CreateTripInput = {
    name: normalizeLine(raw.name),
    destinationCity: normalizeLine(raw.destinationCity),
    destinationCountry: raw.destinationCountry as string,
    startDate: raw.startDate.trim(),
    endDate: raw.endDate.trim(),
    ...(description ? { description } : {}),
  };
  return { errors, value };
}

/**
 * Server field errors (400 problem+json) by field name. Their messages read as continuations
 * ("must not be blank"), so they are prefixed with the field label. Anything for an unknown field
 * is returned in `other` so the caller can show it in a banner.
 */
export function mapServerFieldErrors(fieldErrors: FieldError[]): {
  errors: TripFormErrors;
  other: string[];
} {
  const errors: TripFormErrors = {};
  const other: string[] = [];
  for (const { field, message } of fieldErrors) {
    const known = (TRIP_FIELDS as string[]).includes(field);
    const sentence = known
      ? `${FIELD_LABELS[field as TripField]} ${message}.`
      : `${message.charAt(0).toUpperCase()}${message.slice(1)}.`;
    if (known) {
      const key = field as TripField;
      errors[key] ??= sentence;
    } else {
      other.push(sentence);
    }
  }
  return { errors, other };
}
