package com.tripsync.booking;

import java.time.LocalDate;
import java.util.UUID;

/**
 * A booking's calendar dates and what they are needed with, for the planning insights. The dates are local to each
 * endpoint's own place; times and zones are deliberately left out, so nothing can compare them with the zone-less
 * times of activities.
 *
 * @param category a {@code BookingCategory} name
 * @param status   a {@code BookingStatus} name
 */
public record BookingDates(UUID id, String category, String status, LocalDate startDate, LocalDate endDate,
        UUID activityId) {

    @Override
    public String toString() {
        return "BookingDates[redacted]";
    }
}
