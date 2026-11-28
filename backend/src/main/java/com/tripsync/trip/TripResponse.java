package com.tripsync.trip;

import java.time.Instant;
import java.time.LocalDate;
import java.util.UUID;

/**
 * Dates are yyyy-MM-dd calendar dates; createdAt/updatedAt are UTC instants. description may be null.
 * role is the CALLER's role in the trip ("OWNER" or "MEMBER"); memberCount counts the owner too. cover is null for
 * a trip without a cover photograph; every member is given it.
 */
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
        Instant updatedAt,
        String role,
        int memberCount,
        TripCoverResponse cover) {

    static TripResponse from(TripView view) {
        Trip trip = view.trip();
        return new TripResponse(trip.getId(), trip.getName(), trip.getDestinationCity(),
                trip.getDestinationCountry(), trip.getStartDate(), trip.getEndDate(), trip.getDescription(),
                trip.getOwnerId(), trip.getCreatedAt(), trip.getUpdatedAt(), view.role().name(),
                Math.toIntExact(view.memberCount()), TripCoverResponse.from(trip.getCover()));
    }
}
