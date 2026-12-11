package com.tripsync.itinerary;

/**
 * Which provider a client says a location came from. A claim, never verified. Same values as the CHECK of V10, widened by
 * V17. {@code WIKIDATA}: {@code placeId} is a QID and the data is CC0; nothing about it implies Geoapify.
 */
public enum PlaceSource {
    GEOAPIFY, WIKIDATA
}
