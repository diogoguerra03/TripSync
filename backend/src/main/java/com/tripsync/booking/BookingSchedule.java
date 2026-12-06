package com.tripsync.booking;

import java.util.List;
import java.util.UUID;
import org.springframework.stereotype.Component;

/**
 * The public face of the bookings for planning. It authorizes nothing: the caller has already established, in the
 * same snapshot, that its user is a member of the trip.
 */
@Component
public class BookingSchedule {

    private final BookingRepository bookings;

    BookingSchedule(BookingRepository bookings) {
        this.bookings = bookings;
    }

    /** Every booking of the trip (at most 200), by start date, creation and id; undated ones last. One statement. */
    public List<BookingDates> of(UUID tripId) {
        return bookings.findDates(tripId);
    }
}
