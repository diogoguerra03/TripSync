package com.tripsync.trip;

import java.util.List;

/**
 * The trips the caller is a member of (owned and joined), ordered by startDate, then id. TEMPORARY: at most
 * 200 items and no pagination (no cursor, no total); pagination must be added before a user can
 * realistically have more.
 */
public record TripListResponse(List<TripResponse> items) {

    static TripListResponse from(List<TripView> trips) {
        return new TripListResponse(trips.stream().map(TripResponse::from).toList());
    }
}
