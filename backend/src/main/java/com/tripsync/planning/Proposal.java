package com.tripsync.planning;

import com.tripsync.itinerary.PlaceSource;
import com.tripsync.planning.SuggestionRules.PartOfDay;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * What was suggested, to whom, for which state of which trip: everything applying it needs, so that nothing a client
 * says about a place is ever believed. It exists only inside its token ({@link ProposalCodec}).
 */
record Proposal(UUID id, UUID userId, UUID tripId, Instant expiresAt, String basis, List<Item> items) {

    record Item(String id, LocalDate date, PartOfDay partOfDay, Interest interest, String subCategory, String name,
            Map<String, String> labels, double latitude, double longitude, PlaceSource source, String placeId,
            String attribution, String wikidataId) {

        @Override
        public String toString() {
            return "Item[redacted]";
        }
    }

    @Override
    public String toString() {
        return "Proposal[redacted]";
    }
}
