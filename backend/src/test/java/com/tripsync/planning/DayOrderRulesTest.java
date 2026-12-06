package com.tripsync.planning;

import static org.assertj.core.api.Assertions.assertThat;

import com.tripsync.itinerary.ItineraryStops.DayEntry;
import com.tripsync.planning.DayOrderSuggestion.Excluded;
import com.tripsync.planning.DayOrderSuggestion.Method;
import com.tripsync.planning.DayOrderSuggestion.Reason;
import com.tripsync.planning.DayOrderSuggestion.Status;
import com.tripsync.planning.DayOrderSuggestion.Why;
import java.time.LocalDate;
import java.time.LocalTime;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

/**
 * What moves and what the answer says. Activities are given in itinerary order, at a number of steps of about 1.1 km
 * northwards from a point (null: no coordinates).
 */
class DayOrderRulesTest {

    private static final LocalDate DAY = LocalDate.of(2027, 5, 2);

    private final List<DayEntry> day = new ArrayList<>();

    private enum Kind {
        PLANNED, COMPLETED, CANCELLED
    }

    private UUID add(String time, Double step, Kind kind, boolean transport) {
        UUID id = UUID.randomUUID();
        day.add(new DayEntry(id, day.size(), time == null ? null : LocalTime.parse(time), kind == Kind.PLANNED,
                kind == Kind.CANCELLED, transport, step == null ? null : 38 + step * 0.01,
                step == null ? null : -9.0));
        return id;
    }

    private UUID untimed(double step) {
        return add(null, step, Kind.PLANNED, false);
    }

    private UUID timed(String time, Double step) {
        return add(time, step, Kind.PLANNED, false);
    }

    private DayOrderSuggestion suggest() {
        return suggest(null);
    }

    private DayOrderSuggestion suggest(UUID start) {
        return DayOrderRules.suggest(DAY, day, start);
    }

    private static long metres(double steps) {
        return Math.round(steps * 1111.949);
    }

    @Test
    void aShorterOrderIsSuggestedWithItsFiguresAndSnapshot() {
        UUID a = untimed(0);
        UUID b = untimed(2);
        UUID c = untimed(1);

        DayOrderSuggestion answer = suggest();

        assertThat(answer.status()).isEqualTo(Status.SUGGESTED);
        assertThat(answer.reason()).isNull();
        assertThat(answer.method()).isEqualTo(Method.EXACT);
        assertThat(answer.anchorActivityId()).isNull();
        assertThat(answer.currentIds()).containsExactly(a, b, c);
        assertThat(answer.proposedIds()).containsExactly(a, c, b);
        assertThat(answer.currentMeters()).isCloseTo(metres(3), org.assertj.core.data.Offset.offset(2L));
        assertThat(answer.proposedMeters()).isCloseTo(metres(2), org.assertj.core.data.Offset.offset(2L));
        assertThat(answer.savedMeters()).isEqualTo(answer.currentMeters() - answer.proposedMeters());
        assertThat(answer.savedPercent()).isEqualTo(33.3);
        assertThat(answer.distanceBasis()).isEqualTo("STRAIGHT_LINE");
        assertThat(answer.excluded()).isEmpty();
        assertThat(answer.snapshot()).containsExactly(new DayOrderSuggestion.Version(a, 0),
                new DayOrderSuggestion.Version(b, 1), new DayOrderSuggestion.Version(c, 2));
        assertThat(suggest()).isEqualTo(answer);
    }

    @Test
    void thePathStartsAtTheLastTimedActivityAndEarlierLegsAreNotCounted() {
        UUID breakfast = timed("08:00", 50.0);
        UUID lunch = timed("13:00", 0.0);
        add("14:00", 9.0, Kind.CANCELLED, false);
        UUID far = untimed(2);
        UUID near = untimed(1);

        DayOrderSuggestion answer = suggest();

        assertThat(answer.anchorActivityId()).isEqualTo(lunch);
        assertThat(answer.proposedIds()).containsExactly(near, far);
        assertThat(answer.currentMeters()).isCloseTo(metres(3), org.assertj.core.data.Offset.offset(2L));
        assertThat(answer.proposedMeters()).isCloseTo(metres(2), org.assertj.core.data.Offset.offset(2L));
        assertThat(answer.excluded()).extracting(Excluded::activityId, Excluded::reason).extracting(Object::toString)
                .hasSize(3);
        assertThat(answer.excluded()).extracting(Excluded::reason)
                .containsExactly(Why.TIMED, Why.TIMED, Why.CANCELLED);
        assertThat(answer.currentIds()).doesNotContain(breakfast, lunch);
    }

    @Test
    void completedAndCancelledActivitiesKeepTheirExactPlacesAndCompletedOnesCountInThePath() {
        UUID start = timed("09:00", 0.0);
        UUID far = untimed(3);
        UUID done = add(null, 2.0, Kind.COMPLETED, false);
        UUID dropped = add(null, null, Kind.CANCELLED, true);
        UUID near = untimed(1);

        DayOrderSuggestion answer = suggest();

        assertThat(answer.anchorActivityId()).isEqualTo(start);
        assertThat(answer.currentIds()).containsExactly(far, done, dropped, near);
        assertThat(answer.proposedIds()).containsExactly(near, done, dropped, far);
        // 0-3-2-1 against 0-1-2-3: the legs through the completed one count both times.
        assertThat(answer.currentMeters()).isCloseTo(metres(5), org.assertj.core.data.Offset.offset(3L));
        assertThat(answer.proposedMeters()).isCloseTo(metres(3), org.assertj.core.data.Offset.offset(3L));
        assertThat(answer.excluded()).extracting(Excluded::activityId).containsExactly(start, done, dropped);
        assertThat(answer.excluded()).extracting(Excluded::reason)
                .containsExactly(Why.TIMED, Why.COMPLETED, Why.CANCELLED);
    }

    @Test
    void aFixedActivityAtTheEndStopsASavingThatWouldOnlyHideItsLeg() {
        // Without the completed one at the far end, 0-1-2 would look better than 0-2-1.
        timed("09:00", 0.0);
        untimed(2);
        untimed(1);
        add(null, 0.0, Kind.COMPLETED, false);

        DayOrderSuggestion answer = suggest();

        assertThat(answer.status()).isEqualTo(Status.NO_IMPROVEMENT);
        assertThat(answer.reason()).isEqualTo(Reason.NO_SHORTER_ORDER);
        assertThat(answer.proposedIds()).isEqualTo(answer.currentIds());
        assertThat(answer.savedMeters()).isZero();
        assertThat(answer.savedPercent()).isZero();
        assertThat(answer.proposedMeters()).isEqualTo(answer.currentMeters());
    }

    @ParameterizedTest
    @CsvSource({"0", "1"})
    void aDayWithFewerThanTwoPlannedActivitiesWithoutATimeHasNothingToReorder(int count) {
        timed("09:00", 0.0);
        add(null, 3.0, Kind.COMPLETED, false);
        add(null, 4.0, Kind.CANCELLED, false);
        for (int i = 0; i < count; i++) {
            add(null, null, Kind.PLANNED, true);
        }

        DayOrderSuggestion answer = suggest();

        assertThat(answer.status()).isEqualTo(Status.NOT_APPLICABLE);
        assertThat(answer.reason()).isEqualTo(Reason.NOTHING_TO_REORDER);
        assertThat(answer.method()).isNull();
        assertThat(answer.currentMeters()).isNull();
        assertThat(answer.proposedMeters()).isNull();
        assertThat(answer.savedMeters()).isNull();
        assertThat(answer.savedPercent()).isNull();
        assertThat(answer.proposedIds()).isEqualTo(answer.currentIds());
    }

    @Test
    void anEmptyDayHasNothingToReorder() {
        DayOrderSuggestion answer = suggest();

        assertThat(answer.reason()).isEqualTo(Reason.NOTHING_TO_REORDER);
        assertThat(answer.currentIds()).isEmpty();
        assertThat(answer.snapshot()).isEmpty();
    }

    @ParameterizedTest
    @CsvSource({"movable", "completed", "anchor"})
    void aPointOfThePathWithoutCoordinatesStopsAnySuggestion(String where) {
        timed("09:00", "anchor".equals(where) ? null : 0.0);
        untimed(2);
        untimed(1);
        if (!"anchor".equals(where)) {
            add(null, null, "movable".equals(where) ? Kind.PLANNED : Kind.COMPLETED, false);
        }

        DayOrderSuggestion answer = suggest();

        assertThat(answer.status()).isEqualTo(Status.NOT_APPLICABLE);
        assertThat(answer.reason()).isEqualTo(Reason.MISSING_LOCATION);
        assertThat(answer.blockingActivityIds())
                .containsExactlyElementsOf(day.stream().filter(a -> a.latitude() == null).map(DayEntry::id).toList())
                .hasSize(1);
        assertThat(answer.currentMeters()).isNull();
        assertThat(answer.proposedIds()).isEqualTo(answer.currentIds());
    }

    @Test
    void missingCoordinatesOffThePathDoNotMatter() {
        timed("08:00", null);
        timed("09:00", 0.0);
        add("10:00", null, Kind.CANCELLED, false);
        untimed(2);
        add(null, null, Kind.CANCELLED, false);
        untimed(1);

        assertThat(suggest().status()).isEqualTo(Status.SUGGESTED);
    }

    @Test
    void aTransportActivityWithoutATimeStopsAnySuggestion() {
        untimed(2);
        untimed(1);
        UUID train = add(null, 5.0, Kind.PLANNED, true);

        assertThat(suggest().reason()).isEqualTo(Reason.TRANSPORT_ACTIVITY);
        assertThat(suggest().blockingActivityIds()).containsExactly(train);
        assertThat(suggest().excluded()).contains(new Excluded(train, Why.TRANSPORT));
    }

    /** A transfer located at its departure: measured from there, a correct order would look wrong. */
    @Test
    void aTimedTransportAsTheStartStopsAnySuggestionButAnEarlierOneDoesNot() {
        UUID transfer = add("09:00", 0.0, Kind.PLANNED, true);
        untimed(10);
        untimed(6);

        DayOrderSuggestion answer = suggest();

        assertThat(answer.status()).isEqualTo(Status.NOT_APPLICABLE);
        assertThat(answer.reason()).isEqualTo(Reason.TRANSPORT_ACTIVITY);
        assertThat(answer.blockingActivityIds()).containsExactly(transfer);

        day.add(1, new DayEntry(UUID.randomUUID(), 0, LocalTime.parse("10:00"), true, false, false, 38.0, -9.0));

        assertThat(suggest().status()).isEqualTo(Status.SUGGESTED);
        assertThat(suggest().blockingActivityIds()).isEmpty();
    }

    @Test
    void aRequiredStartComesFirstAndTheRestIsOrderedAfterIt() {
        timed("09:00", 0.0);
        UUID three = untimed(3);
        UUID one = untimed(10);
        UUID two = untimed(2);
        UUID four = untimed(9);

        DayOrderSuggestion answer = suggest(one);

        assertThat(answer.status()).isEqualTo(Status.SUGGESTED);
        assertThat(answer.proposedIds()).containsExactly(one, four, three, two);
    }

    @Test
    void aRequiredStartThatCanOnlyBeLongerOffersNothing() {
        timed("09:00", 0.0);
        untimed(1);
        UUID far = untimed(5);

        DayOrderSuggestion answer = suggest(far);

        assertThat(answer.status()).isEqualTo(Status.NO_IMPROVEMENT);
        assertThat(answer.reason()).isEqualTo(Reason.NO_SHORTER_ORDER);
        assertThat(answer.proposedIds()).isEqualTo(answer.currentIds());
        assertThat(answer.proposedMeters()).isEqualTo(answer.currentMeters());
    }

    /**
     * A line from the anchor: visiting {@code near} then {@code far} saves {@code far - near} against the other
     * order, out of {@code 2 far - near}. In steps of 1.11 km.
     */
    @ParameterizedTest
    @CsvSource({
            "1.0, 1.2, false", // 222 m of 1.55 km: under 300 m
            "1.0, 1.3, true", // 333 m of 1.78 km
            "10.0, 10.9, false", // 1.0 km of 13.1 km: under 10 %
            "10.0, 11.3, true" // 1.4 km of 14.0 km
    })
    void aSavingHasToBeBothAtLeastThreeHundredMetresAndTenPercent(double near, double far, boolean suggested) {
        timed("09:00", 0.0);
        untimed(far);
        untimed(near);

        DayOrderSuggestion answer = suggest();

        assertThat(answer.status()).isEqualTo(suggested ? Status.SUGGESTED : Status.NO_IMPROVEMENT);
        assertThat(answer.reason()).isEqualTo(suggested ? null : Reason.SAVING_TOO_SMALL);
        if (!suggested) {
            assertThat(answer.savedMeters()).isZero();
            assertThat(answer.proposedIds()).isEqualTo(answer.currentIds());
        }
    }

    @Test
    void identicalPositionsNeverProduceASuggestion() {
        for (int i = 0; i < 5; i++) {
            untimed(1);
        }

        DayOrderSuggestion answer = suggest();

        assertThat(answer.reason()).isEqualTo(Reason.NO_SHORTER_ORDER);
        assertThat(answer.currentMeters()).isZero();
        assertThat(answer.savedPercent()).isZero();
    }

    @Test
    void aLargeDayIsSearchedHeuristically() {
        timed("09:00", 0.0);
        for (int i = 20; i > 0; i--) {
            untimed(i);
        }

        DayOrderSuggestion answer = suggest();

        assertThat(answer.method()).isEqualTo(Method.HEURISTIC);
        assertThat(answer.status()).isEqualTo(Status.SUGGESTED);
        assertThat(answer.proposedIds()).containsExactlyElementsOf(answer.currentIds().reversed());
    }

    @Test
    void theExactSearchEndsAtTwelveMovableActivities() {
        for (int i = 0; i < OpenPath.EXACT_LIMIT; i++) {
            untimed(i);
        }
        add(null, 3.0, Kind.COMPLETED, false);
        assertThat(suggest().method()).isEqualTo(Method.EXACT);

        untimed(20);

        assertThat(suggest().method()).isEqualTo(Method.HEURISTIC);
    }
}
