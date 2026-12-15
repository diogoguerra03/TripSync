package com.tripsync.snapshot;

import com.tripsync.places.CandidateProvider.FoundPlace;
import java.util.List;

/**
 * Landmarks and museums of a destination from a stored snapshot. Reads only our own database: it never calls Wikidata or
 * any provider, so a user request can use it. Never throws: any problem is a lookup that is not usable.
 */
public interface LandmarkSnapshots {

    /** What the lookup found. Only {@code FRESH} and {@code STALE} carry places. */
    enum State {
        FRESH, STALE, EXPIRED, MISSING, MISMATCH, INVALID, UNAVAILABLE
    }

    record Lookup(State state, List<FoundPlace> places) {

        public Lookup {
            places = List.copyOf(places);
        }

        public boolean usable() {
            return state == State.FRESH || state == State.STALE;
        }

        public static Lookup none(State state) {
            return new Lookup(state, List.of());
        }
    }

    /** No snapshots at all: the Geoapify-only behaviour. */
    LandmarkSnapshots NONE = (key, latitude, longitude, languages) -> Lookup.none(State.MISSING);

    /**
     * @param destinationKey the folded city and country key of the destination
     * @param latitude the centre the destination resolved to (the snapshot's centre must be near it)
     * @param preferredLanguages the reader's languages, first choice first (may be empty)
     */
    Lookup find(String destinationKey, double latitude, double longitude, List<String> preferredLanguages);
}
