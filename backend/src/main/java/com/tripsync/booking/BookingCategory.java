package com.tripsync.booking;

/** What a booking is. Only the journey-like categories have an origin and a destination (pickup and return for a car). */
enum BookingCategory {
    FLIGHT(true), ACCOMMODATION(false), TRAIN(true), BUS(true), CAR_RENTAL(true), RESTAURANT(false), ACTIVITY(false),
    OTHER(false);

    private final boolean route;

    BookingCategory(boolean route) {
        this.route = route;
    }

    boolean hasRoute() {
        return route;
    }

    /** Exact upper-case name only; anything else is null. */
    static BookingCategory parse(String text) {
        for (BookingCategory category : values()) {
            if (category.name().equals(text)) {
                return category;
            }
        }
        return null;
    }
}
