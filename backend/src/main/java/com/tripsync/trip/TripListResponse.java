package com.tripsync.trip;

import java.util.List;

/**
 * The caller's trips ordered by startDate, then id. TEMPORARY: at most 200 items and no pagination
 * (no cursor, no total); pagination must be added before an owner can realistically have more.
 */
public record TripListResponse(List<TripResponse> items) {

    static TripListResponse from(List<Trip> trips) {
        return new TripListResponse(trips.stream().map(TripResponse::from).toList());
    }
}
