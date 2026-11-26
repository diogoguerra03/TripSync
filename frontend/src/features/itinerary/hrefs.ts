/**
 * The itinerary is a section of the trip's page (`?section=itinerary`), with the selected day in
 * `day`. The activity dialogs carry that `day` too, so closing them returns to the same place even
 * when they were opened directly.
 */
const trip = (tripId: string) => `/trips/${encodeURIComponent(tripId)}` as const;
const dayParam = (day: string | null) => (day ? `day=${encodeURIComponent(day)}` : '');

export const itineraryHref = (tripId: string, day: string | null = null) =>
  `${trip(tripId)}?section=itinerary${day ? `&${dayParam(day)}` : ''}` as const;

/** `date: null` starts as unscheduled. */
export function newActivityHref(tripId: string, date: string | null, day: string | null) {
  const query = [date ? `date=${encodeURIComponent(date)}` : '', dayParam(day)].filter(Boolean);
  return `${trip(tripId)}/activities/new${query.length ? `?${query.join('&')}` : ''}` as const;
}

export const editActivityHref = (tripId: string, activityId: string, day: string | null) =>
  `${trip(tripId)}/activities/${encodeURIComponent(activityId)}${day ? `?${dayParam(day)}` : ''}` as const;
