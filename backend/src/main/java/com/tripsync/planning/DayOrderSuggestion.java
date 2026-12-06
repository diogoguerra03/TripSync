package com.tripsync.planning;

import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

/**
 * An order for the activities without a time of one day. Nothing is written.
 *
 * @param blockingActivityIds the activities that make the day NOT_APPLICABLE for transport or a missing location
 * @param anchorActivityId the last timed activity, where the measured path starts; null without one
 * @param method           how the order was searched; null when it was not
 * @param currentIds       all the activities without a time of the day, as ordered now (what the order route takes)
 * @param proposedIds      the same ids; equal to currentIds unless the status is SUGGESTED
 * @param currentMeters    the measured path now; null when it cannot be measured, as are the three that follow
 * @param distanceBasis    always STRAIGHT_LINE: not a walking or driving distance
 * @param excluded         the day's activities that stay where they are, in itinerary order
 * @param snapshot         every activity of the day in itinerary order, with its version: what this was computed from
 */
record DayOrderSuggestion(LocalDate date, Status status, Reason reason, List<UUID> blockingActivityIds,
        UUID anchorActivityId, Method method, List<UUID> currentIds, List<UUID> proposedIds, Long currentMeters,
        Long proposedMeters, Long savedMeters, Double savedPercent, String distanceBasis, List<Excluded> excluded,
        List<Version> snapshot) {

    enum Status {
        SUGGESTED, NO_IMPROVEMENT, NOT_APPLICABLE
    }

    /** Why there is no suggestion. */
    enum Reason {
        /** NOT_APPLICABLE: fewer than two planned activities without a time. */
        NOTHING_TO_REORDER,
        /** NOT_APPLICABLE: a point of the path is transport, which moves the traveller elsewhere. */
        TRANSPORT_ACTIVITY,
        /** NOT_APPLICABLE: a point of the path has no coordinates, so orders cannot be compared. */
        MISSING_LOCATION,
        /**
         * NO_IMPROVEMENT: no shorter order was found. For an EXACT search there is none; with a required start, none
         * that begins with it.
         */
        NO_SHORTER_ORDER,
        /** NO_IMPROVEMENT: shorter, but by less than is worth acting on. */
        SAVING_TOO_SMALL
    }

    enum Method {
        EXACT, HEURISTIC
    }

    enum Why {
        TIMED, CANCELLED, COMPLETED, TRANSPORT, NO_LOCATION
    }

    record Excluded(UUID activityId, Why reason) {
    }

    record Version(UUID activityId, int version) {
    }
}
