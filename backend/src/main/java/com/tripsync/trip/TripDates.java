package com.tripsync.trip;

import java.time.LocalDate;

/**
 * A trip's calendar date range (both ends included), as a plain value for other features: no entity, nothing
 * that can be changed or written back. See {@link TripParticipation#lockAsMember}.
 */
public record TripDates(LocalDate startDate, LocalDate endDate) {
}
