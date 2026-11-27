package com.tripsync.itinerary;

import com.tripsync.common.TextRules;
import com.tripsync.trip.TripDates;
import java.time.LocalDate;
import java.time.LocalTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Objects;

/**
 * Everything of an activity that a client decides, as it would be stored: the whole resulting activity, whether it
 * comes from a creation or from an existing one with a PATCH applied. Text is already normalised. Two drafts being
 * equal is what makes an edit a no-op.
 */
record ActivityDraft(String title, String description, ActivityCategory category, LocalDate date,
        LocalTime startTime, LocalTime endTime, String locationName, String address, Place place,
        ActivityStatus status) {

    static final int MAX_TITLE = 100;
    static final int MAX_DESCRIPTION = 2000;
    static final int MAX_LOCATION_NAME = Place.MAX_LOCATION_NAME;
    static final int MAX_ADDRESS = Place.MAX_ADDRESS;

    static ActivityDraft of(Activity a) {
        return new ActivityDraft(a.getTitle(), a.getDescription(), a.getCategory(), a.getDate(), a.getStartTime(),
                a.getEndTime(), a.getLocationName(), a.getAddress(), a.getPlace(), a.getStatus());
    }

    /**
     * The rules of the resulting activity. The trip's dates are checked only for a date that is NEW here: one the
     * activity already had stays valid even after the trip's dates moved away from it. Nothing is corrected or
     * dropped to make a draft valid.
     *
     * @param previousDate the date the activity has now, or null (also for a creation)
     * @param trip the trip's dates, read under the trip lock
     * @return {field, message} pairs, empty when valid; messages never repeat a value
     */
    List<Map<String, String>> problems(LocalDate previousDate, TripDates trip) {
        List<Map<String, String>> errors = new ArrayList<>();
        if (title == null || title.isEmpty()) {
            add(errors, ActivityRequest.TITLE, "must not be blank");
        } else {
            add(errors, ActivityRequest.TITLE, TextRules.lineProblem(title, MAX_TITLE));
        }
        add(errors, ActivityRequest.DESCRIPTION, TextRules.multilineProblem(description, MAX_DESCRIPTION));
        add(errors, ActivityRequest.LOCATION_NAME, TextRules.lineProblem(locationName, MAX_LOCATION_NAME));
        add(errors, ActivityRequest.ADDRESS, TextRules.lineProblem(address, MAX_ADDRESS));
        if (date != null && !Objects.equals(date, previousDate)
                && (date.isBefore(trip.startDate()) || date.isAfter(trip.endDate()))) {
            add(errors, ActivityRequest.DATE, "must be within the trip dates");
        }
        if (startTime != null && date == null) {
            add(errors, ActivityRequest.START_TIME, "needs a date: an unscheduled activity has no times");
        }
        if (endTime != null && startTime == null) {
            add(errors, ActivityRequest.END_TIME, "needs a startTime");
        } else if (endTime != null && endTime.equals(startTime)) {
            add(errors, ActivityRequest.END_TIME, "must differ from startTime");
        }
        return errors;
    }

    private static void add(List<Map<String, String>> errors, String field, String message) {
        if (message != null) {
            errors.add(Map.of("field", field, "message", message));
        }
    }

    /** No user text reaches a log. */
    @Override
    public String toString() {
        return "ActivityDraft[redacted]";
    }
}
