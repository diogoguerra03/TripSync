package com.tripsync.booking;

enum BookingStatus {
    PLANNED, BOOKED, CANCELLED;

    /** Exact upper-case name only; anything else is null. */
    static BookingStatus parse(String text) {
        for (BookingStatus status : values()) {
            if (status.name().equals(text)) {
                return status;
            }
        }
        return null;
    }
}
