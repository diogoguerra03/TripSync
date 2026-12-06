package com.tripsync.trip;

/**
 * Where a trip goes, as its owner wrote it: the city (a line of at most 100 characters) and the country (two ASCII
 * letters). Where somebody is going is user data: it never reaches a log.
 */
public record TripDestination(String city, String country) {

    @Override
    public String toString() {
        return "TripDestination[redacted]";
    }
}
