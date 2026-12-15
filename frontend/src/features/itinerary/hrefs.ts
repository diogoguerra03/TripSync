/**
 * The itinerary is a section of the trip's page (`?section=itinerary`), with the selected day in
 * `day` and, on a narrow screen showing the map, `view=map` (the list otherwise). The activity
 * dialogs carry both, so closing them returns to the same place even when opened directly.
 */
export type ItineraryView = 'list' | 'map';

export const parseView = (value: string | string[] | undefined): ItineraryView =>
  (Array.isArray(value) ? value[0] : value) === 'map' ? 'map' : 'list';

const trip = (tripId: string) => `/trips/${encodeURIComponent(tripId)}` as const;
const dayParam = (day: string | null) => (day ? `day=${encodeURIComponent(day)}` : '');
const viewParam = (view: ItineraryView) => (view === 'map' ? 'view=map' : '');
const query = (...parts: string[]) => {
  const used = parts.filter(Boolean);
  return used.length ? `?${used.join('&')}` : '';
};

export const itineraryHref = (
  tripId: string,
  day: string | null = null,
  view: ItineraryView = 'list',
) => `${trip(tripId)}${query('section=itinerary', dayParam(day), viewParam(view))}` as const;

/** `date: null` starts as unscheduled. */
export const newActivityHref = (
  tripId: string,
  date: string | null,
  day: string | null,
  view: ItineraryView = 'list',
) =>
  `${trip(tripId)}/activities/new${query(
    date ? `date=${encodeURIComponent(date)}` : '',
    dayParam(day),
    viewParam(view),
  )}` as const;

export const editActivityHref = (
  tripId: string,
  activityId: string,
  day: string | null,
  view: ItineraryView = 'list',
) =>
  `${trip(tripId)}/activities/${encodeURIComponent(activityId)}${query(dayParam(day), viewParam(view))}` as const;

/** The dialog that suggests a shorter order for a day. */
export const optimizeDayHref = (tripId: string, day: string, view: ItineraryView = 'list') =>
  `${trip(tripId)}/activities/optimize${query(dayParam(day), viewParam(view))}` as const;

/** The dialog that suggests activities for some days of the trip. */
export const suggestActivitiesHref = (
  tripId: string,
  day: string | null,
  view: ItineraryView = 'list',
) => `${trip(tripId)}/activities/suggest${query(dayParam(day), viewParam(view))}` as const;

/** The address is this trip: its page or one of the dialogs over it. */
export function isTripPath(pathname: string, tripId: string) {
  const here = `/trips/${tripId}`;
  return pathname === here || pathname.startsWith(`${here}/`);
}
