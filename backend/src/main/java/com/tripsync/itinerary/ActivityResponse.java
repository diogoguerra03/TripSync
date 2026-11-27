package com.tripsync.itinerary;

import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.format.DateTimeFormatter;
import java.util.UUID;

/**
 * An activity as the API returns it. date is yyyy-MM-dd and the times HH:mm, both the destination's local wall
 * clock; the author is an id and a display name, never an email.
 * place is the whole location or null.
 */
record ActivityResponse(UUID id, UUID tripId, String title, String description, String category, LocalDate date,
        String startTime, String endTime, String locationName, String address, Place place, String status,
        int position,
        int version, Author createdBy, Instant createdAt, Instant updatedAt) {

    record Author(UUID userId, String displayName) {

        @Override
        public String toString() {
            return "Author[redacted]";
        }
    }

    private static final DateTimeFormatter TIME = DateTimeFormatter.ofPattern("HH:mm");

    static ActivityResponse from(ActivityRow row) {
        Activity a = row.activity();
        return new ActivityResponse(a.getId(), a.getTripId(), a.getTitle(), a.getDescription(),
                a.getCategory().name(), a.getDate(), format(a.getStartTime()), format(a.getEndTime()),
                a.getLocationName(), a.getAddress(), a.getPlace(), a.getStatus().name(), a.getPosition(),
                a.getVersion(),
                new Author(a.getCreatedBy(), row.authorName()), a.getCreatedAt(), a.getUpdatedAt());
    }

    private static String format(LocalTime time) {
        return time == null ? null : TIME.format(time);
    }

    /** Spring MVC logs what it writes at DEBUG: no user text there. */
    @Override
    public String toString() {
        return "ActivityResponse[redacted]";
    }
}
