package com.tripsync.itinerary;

import java.util.List;

/** The list envelope of the API: {@code {"items": [...]}}. */
record ActivityListResponse(List<ActivityResponse> items) {

    static ActivityListResponse from(List<ActivityRow> rows) {
        return new ActivityListResponse(rows.stream().map(ActivityResponse::from).toList());
    }

    /** No user text reaches a log. */
    @Override
    public String toString() {
        return "ActivityListResponse[" + items.size() + " items]";
    }
}
