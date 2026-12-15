package com.tripsync.snapshot;

import static com.tripsync.snapshot.SnapshotFixtures.parsed;
import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;

class SnapshotRulesTest {

    @Test
    void aFullAnswerIsAccepted() {
        var verdict = SnapshotRules.check(parsed(40), 0, 500);

        assertThat(verdict.accepted()).isTrue();
        assertThat(verdict.limitReached()).isFalse();
    }

    @Test
    void anEmptyOrNearlyEmptyAnswerIsAFailureNotADestinationWithoutLandmarks() {
        assertThat(SnapshotRules.check(parsed(0), 0, 500).reasons()).contains("TOO_FEW_PLACES");
        assertThat(SnapshotRules.check(parsed(SnapshotRules.MIN_PLACES - 1), 0, 500).accepted()).isFalse();
        assertThat(SnapshotRules.check(parsed(SnapshotRules.MIN_PLACES), 0, 500).accepted()).isTrue();
    }

    @Test
    void anAnswerWhoseRowsMostlyFailTheChecksIsRefused() {
        var good = parsed(20);
        var mostlyBad = new WikidataSnapshotParser.Parsed(good.places(), 60, Map.of("INVALID_QID", 40));

        assertThat(SnapshotRules.check(mostlyBad, 0, 500).reasons()).containsExactly("TOO_MANY_REJECTED_ROWS");
    }

    @Test
    void aRefreshThatLosesMostOfTheActiveSnapshotIsRefused() {
        assertThat(SnapshotRules.check(parsed(20), 100, 500).reasons()).containsExactly("REGRESSION_AGAINST_ACTIVE");
        assertThat(SnapshotRules.check(parsed(50), 100, 500).accepted()).isTrue();
        assertThat(SnapshotRules.check(parsed(49), 100, 500).accepted()).isFalse();
    }

    @Test
    void reachingTheRowLimitIsReportedButNotRefused() {
        var verdict = SnapshotRules.check(new WikidataSnapshotParser.Parsed(parsed(30).places(), 500, Map.of()), 0, 500);

        assertThat(verdict.accepted()).isTrue();
        assertThat(verdict.limitReached()).isTrue();
        assertThat(List.copyOf(verdict.reasons())).isEmpty();
    }

    @Test
    void moreRowsThanTheQueryAskedForIsRefusedBecauseItWouldNeverBeServed() {
        var tooMany = new WikidataSnapshotParser.Parsed(parsed(30).places(), 501, Map.of());

        assertThat(SnapshotRules.check(tooMany, 0, 500).reasons()).containsExactly("TOO_MANY_ROWS");
        assertThat(SnapshotRules.check(new WikidataSnapshotParser.Parsed(parsed(30).places(), 500, Map.of()), 0, 500).accepted())
                .isTrue();
    }

    @Test
    void placesFarOutsideTheRadiusThatWasAskedRevealAServiceErrorAndAreRefused() {
        var places = parsed(30); // all within about 7 km of the fixture centre

        assertThat(SnapshotRules.check(places, 0, 500, SnapshotFixtures.LAT, SnapshotFixtures.LON, 8000).accepted()).isTrue();
        assertThat(SnapshotRules.check(places, 0, 500, SnapshotFixtures.LAT, SnapshotFixtures.LON, 1000).reasons())
                .containsExactly("PLACES_OUTSIDE_RADIUS");
        // Up to a tenth may lie outside (a position of the service rounded across the circle).
        assertThat(SnapshotRules.check(places, 0, 500, SnapshotFixtures.LAT, SnapshotFixtures.LON, 4000).accepted()).isFalse();
    }
}
