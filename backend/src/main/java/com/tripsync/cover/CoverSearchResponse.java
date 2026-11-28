package com.tripsync.cover;

import com.tripsync.trip.TripCoverResponse;
import java.util.List;

/** One page of results, each shaped (and to be credited) like a saved cover. Nothing of it is stored. */
record CoverSearchResponse(List<TripCoverResponse> items, int page, int totalPages) {

    static CoverSearchResponse of(CoverProvider.SearchPage found, int page) {
        return new CoverSearchResponse(found.items().stream().map(TripCoverResponse::from).toList(), page,
                found.totalPages());
    }
}
