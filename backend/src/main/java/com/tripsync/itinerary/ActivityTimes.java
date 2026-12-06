package com.tripsync.itinerary;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.LocalTime;

/**
 * The one reading of an activity's times: the destination's wall clock, where an end before the start is the
 * following day. Shared so that route warnings and planning insights cannot disagree.
 */
public final class ActivityTimes {

    private ActivityTimes() {
    }

    /** When an activity that starts on {@code date} and has an end time ends. */
    public static LocalDateTime end(LocalDate date, LocalTime start, LocalTime end) {
        LocalDateTime ends = date.atTime(end);
        return end.isBefore(start) ? ends.plusDays(1) : ends;
    }
}
