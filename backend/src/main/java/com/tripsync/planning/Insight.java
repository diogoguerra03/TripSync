package com.tripsync.planning;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;
import java.util.UUID;

/**
 * One thing worth a look. Codes and details are data: the wording belongs to the client.
 *
 * @param date        the day it is about, or null (several days, or none)
 * @param dates       the days of an insight about several days, else empty
 * @param activityIds never null
 * @param bookingIds  never null
 * @param details     depends on the code; null when there is nothing to add
 */
record Insight(Code code, Severity severity, LocalDate date, List<LocalDate> dates, List<UUID> activityIds,
        List<UUID> bookingIds, Details details) {

    /** WARNING: the stored data contradicts itself or the budget. INFO: may well be intended. */
    enum Severity {
        WARNING, INFO
    }

    /** Declaration order is response order: warnings first. */
    enum Code {
        BUDGET_EXCEEDED(Severity.WARNING),
        ACTIVITY_OUTSIDE_TRIP_DATES(Severity.WARNING),
        CANCELLED_BOOKING_FOR_PLANNED_ACTIVITY(Severity.WARNING),
        BOOKING_DATE_MISMATCH(Severity.WARNING),
        OVERLAPPING_ACTIVITIES(Severity.WARNING),
        NIGHTS_WITHOUT_ACCOMMODATION(Severity.INFO),
        EMPTY_DAYS(Severity.INFO),
        ACTIVITIES_WITHOUT_LOCATION(Severity.INFO),
        LONG_DISTANCE_BETWEEN_ACTIVITIES(Severity.INFO);

        final Severity severity;

        Code(Severity severity) {
            this.severity = severity;
        }
    }

    sealed interface Details {
    }

    /** {@code activityIds} are the earlier activity and the one that starts before it has ended. */
    record Overlap(LocalDateTime firstEndsAt, LocalDateTime secondStartsAt, long overlapMinutes) implements Details {
    }

    /** {@code activityIds} are the two activities, in itinerary order. */
    record LongDistance(long distanceMeters, long thresholdMeters, String basis) implements Details {
    }

    record BookingDateMismatch(LocalDate activityDate, LocalDate bookingStartDate, LocalDate bookingEndDate)
            implements Details {
    }

    record Budget(String currency, long budgetMinor, long spentMinor, long overByMinor) implements Details {
    }
}
