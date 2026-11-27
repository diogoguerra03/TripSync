import type {
  ActivityCategory,
  ActivityChanges,
  ActivityDto,
  CreateActivityInput,
} from '@/api/activities';
import type { FieldError } from '@/api/client';
import { effectivePlace, pinFor, samePlace, type Pin } from '@/features/places/pin';
import { parseIsoParts } from '@/features/trips/dates';
import {
  codePointLength,
  isAllowedLine,
  isAllowedMultiline,
  NOT_ALLOWED_MESSAGE,
  normalizeDescription,
  normalizeLine,
} from '@/features/trips/validation';

export const TITLE_MAX = 100;
export const ACTIVITY_DESCRIPTION_MAX = 2000;
export const LOCATION_MAX = 100;
export const ADDRESS_MAX = 300;

/** What the form holds, as typed. `date: null` is "unscheduled" ('' is a date not typed yet). */
export type ActivityValues = {
  title: string;
  description: string;
  category: ActivityCategory;
  date: string | null;
  startTime: string;
  endTime: string;
  locationName: string;
  address: string;
  /** The map location last chosen or saved; `effectivePlace` says whether it still applies. */
  pin: Pin | null;
};

/** The fields with an input of their own. */
export type ActivityField = Exclude<keyof ActivityValues, 'pin'>;
export type ActivityErrors = Partial<Record<ActivityField, string>>;

export const ACTIVITY_FIELDS: ActivityField[] = [
  'title',
  'description',
  'category',
  'date',
  'startTime',
  'endTime',
  'locationName',
  'address',
];

export const FIELD_LABEL: Record<ActivityField, string> = {
  title: 'Title',
  description: 'Description',
  category: 'Category',
  date: 'Date',
  startTime: 'Start time',
  endTime: 'End time',
  locationName: 'Location name',
  address: 'Address',
};

export function emptyValues(date: string | null): ActivityValues {
  return {
    title: '',
    description: '',
    category: 'OTHER',
    date,
    startTime: '',
    endTime: '',
    locationName: '',
    address: '',
    pin: null,
  };
}

export function toValues(activity: ActivityDto): ActivityValues {
  return {
    title: activity.title,
    description: activity.description ?? '',
    category: activity.category,
    date: activity.date,
    startTime: activity.startTime ?? '',
    endTime: activity.endTime ?? '',
    locationName: activity.locationName ?? '',
    address: activity.address ?? '',
    pin: activity.place
      ? pinFor(activity.place, activity.locationName ?? '', activity.address ?? '')
      : null,
  };
}

/** What a time field accepts while typing: digits and one colon, at most five characters. */
export function sanitizeTimeInput(text: string): string {
  const kept = text.replace(/[^\d:]/g, '');
  const colon = kept.indexOf(':');
  const single =
    colon < 0 ? kept : kept.slice(0, colon + 1) + kept.slice(colon + 1).replaceAll(':', '');
  return single.slice(0, 5);
}

/** Rewrites "9:30", "930" and "0930" to "09:30"; anything else comes back unchanged. */
export function normalizeTimeText(text: string): string {
  const trimmed = text.trim();
  const match = /^(\d{1,2}):(\d{2})$/.exec(trimmed) ?? /^(\d{1,2})(\d{2})$/.exec(trimmed);
  return match ? `${match[1].padStart(2, '0')}:${match[2]}` : trimmed;
}

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/** The values as they would be sent: normalised text, tidied times. */
export function normalizeValues(values: ActivityValues): ActivityValues {
  return {
    title: normalizeLine(values.title),
    description: normalizeDescription(values.description),
    category: values.category,
    date: values.date === null ? null : values.date.trim(),
    startTime: normalizeTimeText(values.startTime),
    endTime: normalizeTimeText(values.endTime),
    locationName: normalizeLine(values.locationName),
    address: normalizeLine(values.address),
    pin: values.pin,
  };
}

function lineError(text: string, max: number): string | null {
  if (!text) return null;
  if (codePointLength(text) > max) return `Use at most ${max} characters.`;
  return isAllowedLine(text) ? null : NOT_ALLOWED_MESSAGE;
}

export type ValidationContext = {
  tripStart: string;
  tripEnd: string;
  /** The date the activity has now: it stays valid even if it is outside the trip. */
  previousDate: string | null;
};

/**
 * The backend's rules, on normalised values. Times of an unscheduled activity are not checked: they
 * are never sent (the form asks before removing saved ones).
 */
export function validateActivity(
  values: ActivityValues,
  { tripStart, tripEnd, previousDate }: ValidationContext,
): ActivityErrors {
  const v = normalizeValues(values);
  const errors: ActivityErrors = {};
  const set = (field: ActivityField, message: string | null) => {
    if (message) errors[field] = message;
  };
  set('title', v.title ? lineError(v.title, TITLE_MAX) : 'Enter a title.');
  if (codePointLength(v.description) > ACTIVITY_DESCRIPTION_MAX) {
    errors.description = `Use at most ${ACTIVITY_DESCRIPTION_MAX} characters.`;
  } else if (!isAllowedMultiline(v.description)) {
    errors.description = NOT_ALLOWED_MESSAGE;
  }
  set('locationName', lineError(v.locationName, LOCATION_MAX));
  set('address', lineError(v.address, ADDRESS_MAX));

  if (v.date === null) return errors;
  if (!v.date) errors.date = 'Enter a date (YYYY-MM-DD), or choose Unscheduled.';
  else if (!parseIsoParts(v.date)) errors.date = 'Enter a real date as YYYY-MM-DD.';
  else if (v.date !== previousDate && (v.date < tripStart || v.date > tripEnd)) {
    errors.date = `Choose a date within the trip (${tripStart} to ${tripEnd}).`;
  }
  const timeError = 'Use a time from 00:00 to 23:59 (HH:mm).';
  if (v.startTime && !TIME.test(v.startTime)) errors.startTime = timeError;
  if (v.endTime) {
    if (!TIME.test(v.endTime)) errors.endTime = timeError;
    else if (!v.startTime) errors.endTime = 'Add a start time first.';
    else if (v.endTime === v.startTime) errors.endTime = 'The end must differ from the start.';
  }
  return errors;
}

/** The POST body of a valid form: blank optional fields are left out. */
export function buildCreate(values: ActivityValues): CreateActivityInput {
  const v = normalizeValues(values);
  const scheduled = v.date !== null;
  const place = effectivePlace(v);
  return {
    title: v.title,
    category: v.category,
    ...(v.description ? { description: v.description } : {}),
    ...(v.date !== null ? { date: v.date } : {}),
    ...(scheduled && v.startTime ? { startTime: v.startTime } : {}),
    ...(scheduled && v.endTime ? { endTime: v.endTime } : {}),
    ...(v.locationName ? { locationName: v.locationName } : {}),
    ...(v.address ? { address: v.address } : {}),
    ...(place ? { place } : {}),
  };
}

/**
 * The changes of a valid edit against the activity it is based on: only what differs, `null` to
 * clear. An unscheduled activity gets its times cleared. Null when nothing differs.
 *
 * `place` is sent whole when the location differs, `null` when it is gone, and also unchanged when
 * the address changes with it: the server drops a location whose address changes unless told.
 */
export function buildChanges(base: ActivityDto, values: ActivityValues): ActivityChanges | null {
  const v = normalizeValues(values);
  const next = {
    title: v.title,
    description: v.description || null,
    category: v.category,
    date: v.date,
    startTime: v.date === null ? null : v.startTime || null,
    endTime: v.date === null ? null : v.endTime || null,
    locationName: v.locationName || null,
    address: v.address || null,
  };
  const changed = Object.entries(next).filter(
    ([key, value]) => base[key as keyof typeof next] !== value,
  );
  const changes = Object.fromEntries(changed) as ActivityChanges;
  const place = effectivePlace(v);
  const textGone =
    changes.locationName === null && next.address === null && next.locationName === null;
  if (!samePlace(place, base.place) || (place && ('address' in changes || textGone))) {
    changes.place = place;
  }
  return Object.keys(changes).length > 0 ? changes : null;
}

/** Server field errors (400), by field; anything about another field is returned in `other`. */
export function mapActivityFieldErrors(fieldErrors: FieldError[]): {
  errors: ActivityErrors;
  other: string[];
} {
  const errors: ActivityErrors = {};
  const other: string[] = [];
  for (const { field, message } of fieldErrors) {
    if ((ACTIVITY_FIELDS as string[]).includes(field)) {
      const key = field as ActivityField;
      errors[key] ??= `${FIELD_LABEL[key]} ${message}.`;
    } else {
      other.push(`${field} ${message}.`);
    }
  }
  return { errors, other };
}
