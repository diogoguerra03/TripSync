import { ROUTE_CATEGORIES, type BookingDto } from '@/api/bookings';
import { daysBetween, parseIsoParts, weekdayOf } from '@/features/trips/dates';

import { ENDPOINT_NOUNS, ENDPOINT_WORDS } from './labels';
import { durationLabel, endpointLabel, nightsBetween, nightsLabel } from './logic';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** A text that is seen, and what a screen reader says for it. */
export type Said = { text: string; spoken: string };

/**
 * When a booking happens, as a card shows it under its day's heading (the start date). Local times
 * are always exact; the start date is never repeated; the zones are said once, by their city.
 * `spoken` always has everything: full dates, times and IANA zones.
 */
export type When = {
  /** "22:30 → 17:45 +1 day", "Check-in 15:00 · Check-out Thu 14 Jan, 11:00", "19:00–21:30". */
  times: Said | null;
  duration: Said | null;
  nights: Said | null;
  /** "London time", "Lisbon time → Tokyo time": only seen; `times.spoken` says the zones. */
  zones: string | null;
  /** The full IANA zones, for the card's details. */
  zoneDetail: { label: string; zone: string }[];
};

/** The IANA areas whose last part is a city (or an island) people recognise. */
const CITY_AREAS = new Set([
  'Africa',
  'America',
  'Antarctica',
  'Arctic',
  'Asia',
  'Atlantic',
  'Australia',
  'Europe',
  'Indian',
  'Pacific',
]);

/**
 * The city of an IANA zone, as people say it: "America/New_York" → "New York". An older name whose
 * last part is no city ("US/Eastern", "Brazil/East") is said in full.
 */
export function zoneCity(zone: string): string {
  if (zone === 'UTC') return 'UTC';
  const parts = zone.split('/');
  if (parts.length < 2 || !CITY_AREAS.has(parts[0])) return zone;
  return parts[parts.length - 1].replaceAll('_', ' ');
}

const zoneWords = (zone: string) => (zone === 'UTC' ? 'UTC' : `${zoneCity(zone)} time`);

/** "Thu 14 Jan", with the year only when it is not the start's. */
function dayLabel(iso: string, startIso: string): string {
  const p = parseIsoParts(iso);
  if (!p) return iso;
  const sameYear = iso.slice(0, 4) === startIso.slice(0, 4);
  return `${WEEKDAYS[weekdayOf(p)]} ${p.d} ${MONTHS[p.m - 1]}${sameYear ? '' : ` ${p.y}`}`;
}

/** The days from the start date to the end date: 1 for an overnight flight, −1 across the date line. */
function dayShift(startDate: string, endDate: string): number | null {
  const a = parseIsoParts(startDate);
  const b = parseIsoParts(endDate);
  return a && b ? daysBetween(a, b) : null;
}

export function bookingWhen(b: BookingDto): When {
  const route = ROUTE_CATEGORIES.includes(b.category) && b.category !== 'CAR_RENTAL';
  const labelled = b.category === 'ACCOMMODATION' || b.category === 'CAR_RENTAL';
  const words = ENDPOINT_WORDS[b.category];
  const nouns = ENDPOINT_NOUNS[b.category];
  const startTime = b.startDate ? b.startTime : null;
  const endTime = b.endDate ? b.endTime : null;

  // The end, as little of it as is needed after the start: its time on the same day, its time and
  // a day count on a journey (+1 day, −1 day across the date line), or its date.
  let end: string | null = null;
  if (b.startDate && b.endDate) {
    const shift = dayShift(b.startDate, b.endDate);
    if (shift === 0) end = endTime;
    else if (route && endTime && shift !== null && Math.abs(shift) <= 2) {
      end = `${endTime} ${shift > 0 ? '+' : '−'}${Math.abs(shift)} ${Math.abs(shift) === 1 ? 'day' : 'days'}`;
    } else {
      const day = dayLabel(b.endDate, b.startDate);
      end = endTime ? `${day}, ${endTime}` : day;
    }
  }

  let text: string | null = null;
  if (labelled) {
    const parts = [
      startTime ? `${words.start} ${startTime}` : null,
      end ? `${words.end} ${end}` : null,
    ].filter(Boolean);
    text = parts.length ? parts.join(' · ') : null;
  } else if (startTime && end) {
    text = route || !endTime || end !== endTime ? `${startTime} → ${end}` : `${startTime}–${end}`;
  } else if (startTime) text = startTime;
  else if (end) text = `${words.end} ${end}`;

  const spokenParts = [
    b.startDate && (startTime || end)
      ? `${words.start} ${endpointLabel(b.startDate, startTime, startTime ? b.startTimeZone : null)}`
      : null,
    b.endDate && end
      ? `${words.end} ${endpointLabel(b.endDate, endTime, endTime ? b.endTimeZone : null)}`
      : null,
  ].filter(Boolean);
  const times = text ? { text, spoken: spokenParts.join('; ') } : null;

  const startZone = startTime ? b.startTimeZone : null;
  const endZone = endTime ? b.endTimeZone : null;
  let zones: string | null = null;
  const zoneDetail: When['zoneDetail'] = [];
  if (startZone && endZone && startZone !== endZone) {
    zones = `${zoneWords(startZone)} → ${zoneWords(endZone)}`;
    zoneDetail.push({ label: `${nouns.start} time zone`, zone: startZone });
    zoneDetail.push({ label: `${nouns.end} time zone`, zone: endZone });
  } else if (startZone || endZone) {
    const zone = (startZone ?? endZone) as string;
    // One end zoned and the other end's time not: say which end the zone belongs to.
    const lone = (startZone && endTime && !endZone) || (endZone && startTime && !startZone);
    const noun = startZone ? nouns.start : nouns.end;
    zones = lone ? `${noun}: ${zoneWords(zone)}` : zoneWords(zone);
    zoneDetail.push({ label: lone ? `${noun} time zone` : 'Time zone', zone });
  }

  const duration =
    b.durationMinutes !== null
      ? {
          text: durationLabel(b.durationMinutes),
          spoken: `Duration ${durationLabel(b.durationMinutes)}`,
        }
      : null;
  const count = b.category === 'ACCOMMODATION' ? nightsBetween(b.startDate, b.endDate) : null;
  const nights =
    count !== null
      ? {
          text: nightsLabel(count),
          spoken: `${nightsLabel(count)} between the check-in and check-out dates`,
        }
      : null;
  return { times, duration, nights, zones, zoneDetail };
}
