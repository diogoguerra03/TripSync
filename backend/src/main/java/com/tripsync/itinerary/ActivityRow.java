package com.tripsync.itinerary;

/**
 * An activity with its author's display name (never the email), as one query returns them. In the list query a
 * member's trip without activities is one row with both null.
 */
record ActivityRow(Activity activity, String authorName) {

    /** No name reaches a log. */
    @Override
    public String toString() {
        return "ActivityRow[redacted]";
    }
}
