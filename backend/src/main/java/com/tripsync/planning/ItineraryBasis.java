package com.tripsync.planning;

import com.tripsync.itinerary.ItineraryStops.Revision;
import com.tripsync.trip.TripDates;
import com.tripsync.trip.TripDestination;
import java.util.Comparator;
import java.util.HexFormat;
import java.util.List;

/**
 * The state of a trip that a proposal was made for: destination, dates, and which activities exist at which version.
 * Positions are left out: reordering a day changes nothing that an addition at its end depends on.
 */
final class ItineraryBasis {

    private ItineraryBasis() {
    }

    static String of(TripDestination destination, TripDates dates, List<Revision> activities) {
        // The city is a single line, so the line breaks separate the parts unambiguously.
        StringBuilder text = new StringBuilder("v1\n").append(destination.city()).append('\n')
                .append(destination.country()).append('\n').append(dates.startDate()).append('\n')
                .append(dates.endDate()).append('\n');
        activities.stream().sorted(Comparator.comparing(Revision::id))
                .forEach(a -> text.append(a.id()).append(':').append(a.version()).append('\n'));
        return HexFormat.of().formatHex(ProposalCodec.sha256(text.toString()));
    }
}
