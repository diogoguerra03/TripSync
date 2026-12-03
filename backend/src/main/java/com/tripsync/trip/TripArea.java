package com.tripsync.trip;

import java.util.Locale;

/**
 * A part of a trip that a client reads over REST and may have to read again. This is the whole content of a change
 * event: no record, no id, no value.
 */
public enum TripArea {
    TRIP, MEMBERS, ITINERARY, FINANCE, BOOKINGS, CHECKLISTS;

    public String wireName() {
        return name().toLowerCase(Locale.ROOT);
    }

    /** What editing or deleting an expense changes: the money views, and the bookings that show a linked expense. */
    public static TripArea[] expenseEditAreas() {
        return new TripArea[] {FINANCE, BOOKINGS};
    }

    /**
     * What a join, a departure or an ownership transfer changes: the member list, the trip's role and count, who may
     * delete checklists and bookings, checklist assignees and the people of the money routes.
     */
    public static TripArea[] membershipAreas() {
        return new TripArea[] {TRIP, MEMBERS, FINANCE, BOOKINGS, CHECKLISTS};
    }
}
