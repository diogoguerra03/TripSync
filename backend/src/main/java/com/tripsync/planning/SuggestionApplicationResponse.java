package com.tripsync.planning;

import java.util.List;
import java.util.UUID;

/** What an application created; an exact retry gets the same. The activities are read from the itinerary. */
record SuggestionApplicationResponse(UUID proposalId, List<Created> activities) {

    record Created(String suggestionId, UUID activityId) {
    }
}
