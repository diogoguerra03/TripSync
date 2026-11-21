package com.tripsync.trip;

import java.time.Instant;
import java.time.LocalDate;
import java.util.UUID;

/** Dates are yyyy-MM-dd calendar dates; createdAt/updatedAt are UTC instants. description may be null. */
public record TripResponse(
        UUID id,
        String name,
        String destinationCity,
        String destinationCountry,
        LocalDate startDate,
        LocalDate endDate,
        String description,
        UUID ownerId,
        Instant createdAt,
        Instant updatedAt) {

    static TripResponse from(Trip trip) {
        return new TripResponse(trip.getId(), trip.getName(), trip.getDestinationCity(),
                trip.getDestinationCountry(), trip.getStartDate(), trip.getEndDate(), trip.getDescription(),
                trip.getOwnerId(), trip.getCreatedAt(), trip.getUpdatedAt());
    }
}
