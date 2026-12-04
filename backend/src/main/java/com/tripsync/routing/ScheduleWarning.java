package com.tripsync.routing;

import com.tripsync.itinerary.ItineraryStops.Stop;
import java.time.Duration;
import java.time.LocalDate;
import java.time.LocalDateTime;

/**
 * What the times of two consecutive activities of one day say about the way between them. They are the
 * destination's wall clock and are compared as such: no time zone or clock change is accounted for.
 *
 * @param availableSeconds from the end of the first (its start when it has no end) to the start of the second;
 *                         negative for an overlap
 * @param requiredSeconds  the travel time; null for an overlap
 */
record ScheduleWarning(Type type, long availableSeconds, Long requiredSeconds) {

    enum Type {
        /** The first ends after the second starts, whatever the travel. */
        OVERLAP,
        /** The travel alone is longer than the time there is. */
        INSUFFICIENT_TIME
    }

    /** Only the times of day matter, so any one date will do. */
    private static final LocalDate ANY_DAY = LocalDate.of(2000, 1, 1);

    /** @param travelSeconds null when there is no travel time (no route, no location, not calculated) */
    static ScheduleWarning between(Stop from, Stop to, Long travelSeconds) {
        if (from.startTime() == null || to.startTime() == null) {
            return null;
        }
        LocalDateTime free = ANY_DAY.atTime(from.startTime());
        if (from.endTime() != null) {
            free = ANY_DAY.atTime(from.endTime());
            if (from.endTime().isBefore(from.startTime())) {
                free = free.plusDays(1); // an end before the start is the following day
            }
        }
        long available = Duration.between(free, ANY_DAY.atTime(to.startTime())).toSeconds();
        if (from.endTime() != null && available < 0) {
            return new ScheduleWarning(Type.OVERLAP, available, null);
        }
        if (travelSeconds != null && travelSeconds > available) {
            return new ScheduleWarning(Type.INSUFFICIENT_TIME, available, travelSeconds);
        }
        return null;
    }
}
