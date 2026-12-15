package com.tripsync.planning;

import static org.assertj.core.api.Assertions.assertThat;

import com.tripsync.itinerary.ItineraryStops.Known;
import com.tripsync.itinerary.PlaceSource;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;

/** The exclusion rule applied again to chosen suggestions. */
class ExistingPlaceRecheckTest {

    private static Candidate place(String id, String name) {
        return new Candidate(id, name, 38.7, -9.14, id, "c", Interest.LANDMARKS, "tourism.sights", 0, 0,
                PlaceSource.GEOAPIFY, null, Map.of(), 0);
    }

    @Test
    void theSimilarNameRuleIsNotAppliedAgainAmongChosenPlacesButStillAgainstTheTrips() {
        // The generation can keep both (a museum and a monument, say); the sort that told them apart is not carried.
        List<Candidate> chosen = List.of(place("a", "Torre de Santa Maria"), place("b", "Torre da Santa Maria"));

        assertThat(CandidateRules.anyTaken(chosen, List.of(), "Lisboa")).isFalse();
        assertThat(CandidateRules.anyTaken(chosen.subList(1, 2),
                List.of(new Known("Torre de Santa Maria", null, null, 38.7, -9.14)), "Lisboa")).isTrue();
        assertThat(CandidateRules.anyTaken(List.of(place("a", "Um"), place("a", "Outro")), List.of(), "Lisboa"))
                .isTrue();
    }
}
