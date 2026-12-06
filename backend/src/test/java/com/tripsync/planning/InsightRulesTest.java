package com.tripsync.planning;

import static org.assertj.core.api.Assertions.assertThat;

import com.tripsync.booking.BookingDates;
import com.tripsync.itinerary.ItineraryStops.Scheduled;
import com.tripsync.planning.Insight.Code;
import com.tripsync.trip.TripDates;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.LocalTime;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;

/** The rules alone: a trip of 1 to 4 May 2027, with activities given in itinerary order. */
class InsightRulesTest {

    private static final LocalDate MAY_1 = LocalDate.of(2027, 5, 1);
    private static final LocalDate MAY_2 = MAY_1.plusDays(1);
    private static final LocalDate MAY_3 = MAY_1.plusDays(2);
    private static final LocalDate MAY_4 = MAY_1.plusDays(3);
    private static final TripDates TRIP = new TripDates(MAY_1, MAY_4);

    private final List<Scheduled> activities = new ArrayList<>();
    private final List<BookingDates> bookings = new ArrayList<>();
    private Long budget;
    private long spent;
    private TripDates trip = TRIP;

    // ---- fixtures

    /** A builder of one activity: planned, not transport, without times or location unless said. */
    private final class Activity {
        private final LocalDate date;
        private LocalTime start;
        private LocalTime end;
        private boolean planned = true;
        private boolean cancelled;
        private boolean transport;
        private Double latitude;
        private Double longitude;

        Activity(LocalDate date) {
            this.date = date;
        }

        Activity from(String time) {
            start = LocalTime.parse(time);
            return this;
        }

        Activity to(String time) {
            end = LocalTime.parse(time);
            return this;
        }

        Activity completed() {
            planned = false;
            return this;
        }

        Activity cancelled() {
            planned = false;
            cancelled = true;
            return this;
        }

        Activity transport() {
            transport = true;
            return this;
        }

        Activity at(double lat, double lon) {
            latitude = lat;
            longitude = lon;
            return this;
        }

        Activity located() {
            return at(38.7, -9.1);
        }

        UUID add() {
            UUID id = UUID.randomUUID();
            activities.add(new Scheduled(id, date, start, end, planned, cancelled, transport, latitude, longitude));
            return id;
        }
    }

    private Activity on(LocalDate date) {
        return new Activity(date);
    }

    private UUID booking(String category, String status, LocalDate start, LocalDate end, UUID activity) {
        UUID id = UUID.randomUUID();
        bookings.add(new BookingDates(id, category, status, start, end, activity));
        return id;
    }

    private UUID stay(LocalDate from, LocalDate to) {
        return booking("ACCOMMODATION", "BOOKED", from, to, null);
    }

    private InsightsResponse evaluate() {
        return InsightRules.evaluate(new InsightRules.Input(trip, "EUR", budget, spent, activities, bookings));
    }

    private List<Insight> only(Code code) {
        return evaluate().insights().stream().filter(i -> i.code() == code).toList();
    }

    // ---- the whole

    @Test
    void anEmptyTripHasNothingToSay() {
        assertThat(evaluate()).isEqualTo(new InsightsResponse(List.of(), 0, false));
    }

    @Test
    void onlyEmptyDaysAndMissingStaysAndOtherSuggestionsAreInfo() {
        assertThat(Code.values()).filteredOn(c -> c.severity == Insight.Severity.INFO).containsExactly(
                Code.NIGHTS_WITHOUT_ACCOMMODATION, Code.EMPTY_DAYS, Code.ACTIVITIES_WITHOUT_LOCATION,
                Code.LONG_DISTANCE_BETWEEN_ACTIVITIES);
        assertThat(Code.values()).extracting(c -> c.severity)
                .isSortedAccordingTo(Comparator.naturalOrder());
    }

    @Test
    void insightsComeInCodeThenDayOrderAndRepeatExactly() {
        budget = 1L;
        spent = 2;
        on(MAY_3).from("10:00").to("11:00").add();
        on(MAY_3).from("10:30").add();
        on(MAY_1).from("10:00").to("11:00").add();
        on(MAY_1).from("10:30").add();

        InsightsResponse first = evaluate();

        assertThat(first.insights()).extracting(Insight::code, Insight::date).containsExactly(
                org.assertj.core.groups.Tuple.tuple(Code.BUDGET_EXCEEDED, null),
                org.assertj.core.groups.Tuple.tuple(Code.OVERLAPPING_ACTIVITIES, MAY_1),
                org.assertj.core.groups.Tuple.tuple(Code.OVERLAPPING_ACTIVITIES, MAY_3),
                org.assertj.core.groups.Tuple.tuple(Code.EMPTY_DAYS, null),
                org.assertj.core.groups.Tuple.tuple(Code.ACTIVITIES_WITHOUT_LOCATION, MAY_1),
                org.assertj.core.groups.Tuple.tuple(Code.ACTIVITIES_WITHOUT_LOCATION, MAY_3));
        assertThat(evaluate()).isEqualTo(first);
        assertThat(first.total()).isEqualTo(6);
        assertThat(first.truncated()).isFalse();
    }

    @Test
    void theListIsCutAtTheLimitAndSaysSo() {
        for (int i = 0; i < 300; i++) {
            on(MAY_1).from("10:00").to("11:00").add();
        }

        InsightsResponse response = evaluate();

        assertThat(response.insights()).hasSize(InsightRules.MAX_INSIGHTS)
                .extracting(Insight::code).isSorted()
                .filteredOn(Code.OVERLAPPING_ACTIVITIES::equals).hasSize(InsightRules.MAX_INSIGHTS - 2);
        assertThat(response.total()).isEqualTo(299 + 2); // overlaps, empty days, one day without locations
        assertThat(response.truncated()).isTrue();
    }

    @Test
    void cuttingTheListNeverLosesAWholeCode() {
        for (int i = 0; i < 250; i++) {
            booking("OTHER", "BOOKED", MAY_4, null, on(MAY_1).from("10:00").to("11:00").add());
        }

        InsightsResponse response = evaluate();

        assertThat(response.insights()).hasSize(InsightRules.MAX_INSIGHTS).extracting(Insight::code)
                .contains(Code.BOOKING_DATE_MISMATCH, Code.OVERLAPPING_ACTIVITIES, Code.EMPTY_DAYS,
                        Code.ACTIVITIES_WITHOUT_LOCATION);
        assertThat(response.total()).isEqualTo(250 + 249 + 2);
    }

    // ---- overlaps

    @Test
    void anActivityStartingBeforeAnotherEndsOverlapsIt() {
        UUID first = on(MAY_1).from("10:00").to("11:30").add();
        UUID second = on(MAY_1).from("11:00").to("12:00").add();

        assertThat(only(Code.OVERLAPPING_ACTIVITIES)).singleElement().satisfies(i -> {
            assertThat(i.date()).isEqualTo(MAY_1);
            assertThat(i.activityIds()).containsExactly(first, second);
            assertThat(i.details()).isEqualTo(new Insight.Overlap(LocalDateTime.of(2027, 5, 1, 11, 30),
                    LocalDateTime.of(2027, 5, 1, 11, 0), 30));
        });
    }

    @Test
    void touchingIsNotOverlappingAndAnActivityWithoutAnEndIsNeverOverlapped() {
        on(MAY_1).from("10:00").to("11:00").add();
        on(MAY_1).from("11:00").add();
        on(MAY_1).from("11:30").add();
        on(MAY_1).add();

        assertThat(only(Code.OVERLAPPING_ACTIVITIES)).isEmpty();
    }

    @Test
    void anEndBeforeTheStartRunsIntoTheNextDay() {
        UUID night = on(MAY_1).from("22:00").to("02:00").add();
        UUID early = on(MAY_2).from("01:00").to("01:30").add();
        on(MAY_2).from("02:00").add();

        assertThat(only(Code.OVERLAPPING_ACTIVITIES)).singleElement().satisfies(i -> {
            assertThat(i.date()).isEqualTo(MAY_2);
            assertThat(i.activityIds()).containsExactly(night, early);
            assertThat(((Insight.Overlap) i.details()).overlapMinutes()).isEqualTo(60);
        });
    }

    @Test
    void midnightAsAnEndIsTheEndOfTheDayAndNoFurther() {
        on(MAY_1).from("22:00").to("00:00").add();
        on(MAY_2).from("00:00").to("01:00").add();

        assertThat(only(Code.OVERLAPPING_ACTIVITIES)).isEmpty();
    }

    @Test
    void everyActivityInsideALongOneIsReportedOnceAgainstIt() {
        UUID day = on(MAY_1).from("09:00").to("18:00").add();
        UUID lunch = on(MAY_1).from("12:00").to("13:00").add();
        UUID tour = on(MAY_1).from("15:00").to("16:00").add();

        assertThat(only(Code.OVERLAPPING_ACTIVITIES)).extracting(Insight::activityIds)
                .containsExactly(List.of(day, lunch), List.of(day, tour));
    }

    @Test
    void ofTwoStartingTogetherTheOneWithoutAnEndStartsDuringTheOther() {
        UUID open = on(MAY_1).from("10:00").add();
        UUID closed = on(MAY_1).from("10:00").to("11:00").add();

        assertThat(only(Code.OVERLAPPING_ACTIVITIES)).singleElement()
                .satisfies(i -> assertThat(i.activityIds()).containsExactly(closed, open));
    }

    @Test
    void cancelledActivitiesDoNotOverlapAndNeitherDoTwoCompletedOnes() {
        on(MAY_1).from("10:00").to("12:00").cancelled().add();
        on(MAY_1).from("11:00").to("13:00").add();
        on(MAY_2).from("10:00").to("12:00").completed().add();
        on(MAY_2).from("11:00").to("13:00").completed().add();

        assertThat(only(Code.OVERLAPPING_ACTIVITIES)).isEmpty();
    }

    @Test
    void aPlannedActivityIsStillSeenBehindACompletedOneThatEndsLater() {
        on(MAY_1).from("09:00").to("18:00").completed().add();
        UUID planned = on(MAY_1).from("10:00").to("12:00").add();
        UUID done = on(MAY_1).from("11:00").to("11:30").completed().add();

        assertThat(only(Code.OVERLAPPING_ACTIVITIES)).extracting(Insight::activityIds)
                .contains(List.of(planned, done)).hasSize(2);
    }

    @Test
    void twoPlannedActivitiesAreReportedToEachOtherBehindACompletedOne() {
        UUID done = on(MAY_1).from("09:00").to("18:00").completed().add();
        UUID first = on(MAY_1).from("10:00").to("12:00").add();
        UUID second = on(MAY_1).from("11:00").to("13:00").add();

        assertThat(only(Code.OVERLAPPING_ACTIVITIES)).extracting(Insight::activityIds)
                .containsExactly(List.of(done, first), List.of(first, second));
    }

    // ---- outside the trip

    @Test
    void plannedActivitiesOutsideTheTripDatesAreGroupedByDay() {
        UUID before = on(MAY_1.minusDays(1)).add();
        UUID after1 = on(MAY_4.plusDays(1)).add();
        UUID after2 = on(MAY_4.plusDays(1)).add();
        on(MAY_4.plusDays(2)).cancelled().add();
        on(MAY_4.plusDays(3)).completed().add();
        on(MAY_1).add();
        on(MAY_4).add();
        on(null).add();

        assertThat(only(Code.ACTIVITY_OUTSIDE_TRIP_DATES)).extracting(Insight::date, Insight::activityIds)
                .containsExactly(org.assertj.core.groups.Tuple.tuple(MAY_1.minusDays(1), List.of(before)),
                        org.assertj.core.groups.Tuple.tuple(MAY_4.plusDays(1), List.of(after1, after2)));
        assertThat(only(Code.ACTIVITIES_WITHOUT_LOCATION)).extracting(Insight::date).containsExactly(MAY_1, MAY_4);
    }

    // ---- locations and distances

    @Test
    void plannedScheduledActivitiesWithoutAPositionAreListedByDay() {
        UUID missing = on(MAY_2).add();
        on(MAY_2).located().add();
        on(MAY_2).completed().add();
        on(MAY_2).cancelled().add();
        on(null).add();

        assertThat(only(Code.ACTIVITIES_WITHOUT_LOCATION)).singleElement().satisfies(i -> {
            assertThat(i.date()).isEqualTo(MAY_2);
            assertThat(i.activityIds()).containsExactly(missing);
            assertThat(i.details()).isNull();
        });
    }

    /** Along a meridian one degree is 111 195 m: 0.2697 degrees is just under 30 km, 0.2699 just over. */
    @ParameterizedTest
    @CsvSource({"0.2697, false", "0.2699, true"})
    void onlyAHopFartherThanTheThresholdIsReported(double degrees, boolean reported) {
        UUID from = on(MAY_1).at(38, -9).add();
        UUID to = on(MAY_1).at(38 + degrees, -9).add();

        List<Insight> found = only(Code.LONG_DISTANCE_BETWEEN_ACTIVITIES);

        assertThat(found).hasSize(reported ? 1 : 0);
        if (reported) {
            assertThat(found.getFirst().activityIds()).containsExactly(from, to);
            Insight.LongDistance details = (Insight.LongDistance) found.getFirst().details();
            assertThat(details.distanceMeters()).isBetween(30_001L, 30_050L);
            assertThat(details.thresholdMeters()).isEqualTo(30_000);
            assertThat(details.basis()).isEqualTo("STRAIGHT_LINE");
        }
    }

    @Test
    void aTransportActivityExplainsTheDistanceOnEitherSide() {
        on(MAY_1).at(38, -9).add();
        on(MAY_1).at(38, -9).transport().add();
        on(MAY_1).at(41, -8).add();
        on(MAY_2).at(38, -9).transport().add();
        on(MAY_2).at(41, -8).add();
        on(MAY_3).at(38, -9).add();
        on(MAY_3).at(41, -8).transport().add();

        assertThat(only(Code.LONG_DISTANCE_BETWEEN_ACTIVITIES)).isEmpty();
    }

    @Test
    void distancesAreNotMeasuredAcrossDaysOrAGapInLocationsOrBetweenCompletedOrUnscheduled() {
        on(MAY_1).at(38, -9).add();
        on(MAY_2).at(41, -8).add();
        on(MAY_2).add();
        on(MAY_2).at(38, -9).add();
        on(MAY_3).at(38, -9).completed().add();
        on(MAY_3).at(41, -8).completed().add();
        on(null).at(38, -9).add();
        on(null).at(41, -8).add();

        assertThat(only(Code.LONG_DISTANCE_BETWEEN_ACTIVITIES)).isEmpty();
    }

    @Test
    void aCancelledActivityIsSkippedAsInRouting() {
        UUID from = on(MAY_1).at(38, -9).completed().add();
        on(MAY_1).at(38, -9).cancelled().add();
        UUID to = on(MAY_1).at(41, -8).add();

        assertThat(only(Code.LONG_DISTANCE_BETWEEN_ACTIVITIES)).singleElement()
                .satisfies(i -> assertThat(i.activityIds()).containsExactly(from, to));
    }

    // ---- empty days

    @Test
    void daysWithoutActivitiesAreOneSuggestion() {
        on(MAY_2).add();
        on(MAY_3).cancelled().add();
        on(MAY_4).completed().add();

        assertThat(only(Code.EMPTY_DAYS)).singleElement().satisfies(i -> {
            assertThat(i.severity()).isEqualTo(Insight.Severity.INFO);
            assertThat(i.date()).isNull();
            assertThat(i.dates()).containsExactly(MAY_1, MAY_3);
        });
    }

    @Test
    void aPlanWithNothingOnAnyTripDayHasNoListOfEmptyDays() {
        on(null).add();
        on(MAY_4.plusDays(1)).add();
        on(MAY_2).cancelled().add();
        booking("FLIGHT", "BOOKED", MAY_1, MAY_1, null);

        assertThat(only(Code.EMPTY_DAYS)).isEmpty();
    }

    @Test
    void aJourneyOrReservationFillsItsDaysButAStayACarOrACancelledBookingDoesNot() {
        on(MAY_1).add();
        booking("FLIGHT", "PLANNED", MAY_2, null, null);
        booking("RESTAURANT", "CANCELLED", MAY_3, null, null);
        booking("ACCOMMODATION", "BOOKED", MAY_3, MAY_4, null);
        booking("CAR_RENTAL", "BOOKED", MAY_3, MAY_4, null);

        assertThat(only(Code.EMPTY_DAYS)).singleElement()
                .satisfies(i -> assertThat(i.dates()).containsExactly(MAY_3, MAY_4));
    }

    @Test
    void aTourOverSeveralDaysFillsThemAllButAReturnJourneyDoesNot() {
        on(MAY_1).add();
        booking("OTHER", "BOOKED", MAY_1, MAY_3, null);

        assertThat(only(Code.EMPTY_DAYS)).singleElement().satisfies(i -> assertThat(i.dates()).containsExactly(MAY_4));

        bookings.clear();
        booking("ACTIVITY", "BOOKED", MAY_2, MAY_4, null);
        assertThat(only(Code.EMPTY_DAYS)).isEmpty();

        bookings.clear();
        booking("FLIGHT", "BOOKED", MAY_1, MAY_4, null);
        assertThat(only(Code.EMPTY_DAYS)).singleElement()
                .satisfies(i -> assertThat(i.dates()).containsExactly(MAY_2, MAY_3));
    }

    // ---- nights

    @Test
    void theNightsNoStayCoversAreOneSuggestionAndTheLastDayHasNoNight() {
        stay(MAY_1, MAY_2);

        assertThat(only(Code.NIGHTS_WITHOUT_ACCOMMODATION)).singleElement().satisfies(i -> {
            assertThat(i.severity()).isEqualTo(Insight.Severity.INFO);
            assertThat(i.dates()).containsExactly(MAY_2, MAY_3);
        });
    }

    @Test
    void staysFromBeforeToAfterTheTripCoverIt() {
        stay(MAY_1.minusDays(2), MAY_2);
        stay(MAY_2, MAY_4.plusDays(3));

        assertThat(only(Code.NIGHTS_WITHOUT_ACCOMMODATION)).isEmpty();
    }

    @Test
    void aTripThatRecordsNoStayIsNotAskedAboutNights() {
        booking("FLIGHT", "BOOKED", MAY_1, MAY_1, null);
        booking("ACCOMMODATION", "CANCELLED", MAY_1, MAY_4, null);

        assertThat(only(Code.NIGHTS_WITHOUT_ACCOMMODATION)).isEmpty();
    }

    @ParameterizedTest
    @ValueSource(strings = {"start", "end"})
    void aStayWithAnUnknownExtentSilencesTheSuggestion(String missing) {
        stay(MAY_1, MAY_2);
        stay("start".equals(missing) ? null : MAY_2, null);

        assertThat(only(Code.NIGHTS_WITHOUT_ACCOMMODATION)).isEmpty();
    }

    @Test
    void aStayEnteredWithTheSameDayTwiceCoversThatNight() {
        stay(MAY_1, MAY_1);
        stay(MAY_2, MAY_4);

        assertThat(only(Code.NIGHTS_WITHOUT_ACCOMMODATION)).isEmpty();
    }

    @Test
    void anOvernightJourneyNeedsNoStayButACancelledOneDoesNotCount() {
        stay(MAY_3, MAY_4);
        booking("BUS", "BOOKED", MAY_1, MAY_2, null);
        booking("TRAIN", "CANCELLED", MAY_2, MAY_3, null);

        assertThat(only(Code.NIGHTS_WITHOUT_ACCOMMODATION)).singleElement()
                .satisfies(i -> assertThat(i.dates()).containsExactly(MAY_2));
    }

    @Test
    void aOneDayTripHasNoNights() {
        trip = new TripDates(MAY_1, MAY_1);
        stay(MAY_2, MAY_3);

        assertThat(only(Code.NIGHTS_WITHOUT_ACCOMMODATION)).isEmpty();
    }

    // ---- linked bookings

    @Test
    void anActivityOnADayItsBookingDoesNotCoverIsAMismatch() {
        UUID activity = on(MAY_3).add();
        UUID booking = booking("RESTAURANT", "BOOKED", MAY_2, null, activity);

        assertThat(only(Code.BOOKING_DATE_MISMATCH)).singleElement().satisfies(i -> {
            assertThat(i.date()).isEqualTo(MAY_3);
            assertThat(i.activityIds()).containsExactly(activity);
            assertThat(i.bookingIds()).containsExactly(booking);
            assertThat(i.details()).isEqualTo(new Insight.BookingDateMismatch(MAY_3, MAY_2, null));
        });
    }

    @Test
    void anyDayFromTheBookingsStartToItsEndAgrees() {
        for (LocalDate day : List.of(MAY_1, MAY_2, MAY_3)) {
            booking("ACCOMMODATION", "BOOKED", MAY_1, MAY_3, on(day).add());
        }

        assertThat(only(Code.BOOKING_DATE_MISMATCH)).isEmpty();
    }

    @Test
    void datesThatReadBackwardsAcrossZonesStillSpanBothDays() {
        UUID departure = on(MAY_2).add();
        booking("FLIGHT", "BOOKED", MAY_2, MAY_1, departure);
        booking("FLIGHT", "BOOKED", MAY_2, MAY_1, on(MAY_1).add());

        assertThat(only(Code.BOOKING_DATE_MISMATCH)).isEmpty();
    }

    @Test
    void anOvernightActivityAgreesWithABookingOnTheDayItEnds() {
        booking("RESTAURANT", "BOOKED", MAY_2, null, on(MAY_1).from("23:00").to("01:00").add());

        assertThat(only(Code.BOOKING_DATE_MISMATCH)).isEmpty();
    }

    @Test
    void anActivityEndingAtMidnightDoesNotReachTheNextDaysBooking() {
        booking("RESTAURANT", "BOOKED", MAY_2, null, on(MAY_1).from("22:00").to("00:00").add());

        assertThat(only(Code.BOOKING_DATE_MISMATCH)).hasSize(1);
    }

    @ParameterizedTest
    @ValueSource(strings = {"ACCOMMODATION", "CAR_RENTAL", "FLIGHT", "TRAIN", "BUS"})
    void withoutAnEndDateOnlyAnEarlierActivityCertainlyDisagrees(String category) {
        booking(category, "BOOKED", MAY_2, null, on(MAY_4).add());
        UUID early = on(MAY_1).add();
        booking(category, "BOOKED", MAY_2, null, early);

        assertThat(only(Code.BOOKING_DATE_MISMATCH)).singleElement()
                .satisfies(i -> assertThat(i.activityIds()).containsExactly(early));
    }

    @Test
    void nothingToCompareIsNotAMismatch() {
        booking("OTHER", "BOOKED", null, null, on(MAY_1).add());
        booking("OTHER", "BOOKED", MAY_1, null, on(null).add());
        booking("OTHER", "BOOKED", MAY_1, null, on(MAY_3).completed().add());
        booking("OTHER", "BOOKED", MAY_1, null, on(MAY_3).cancelled().add());
        booking("OTHER", "CANCELLED", MAY_1, null, on(MAY_3).add());
        booking("OTHER", "BOOKED", MAY_1, null, UUID.randomUUID());

        assertThat(only(Code.BOOKING_DATE_MISMATCH)).isEmpty();
    }

    @Test
    void aPlannedActivityWhoseOnlyBookingsWereCancelledIsAWarning() {
        UUID activity = on(MAY_2).add();
        UUID first = booking("ACTIVITY", "CANCELLED", MAY_2, null, activity);
        UUID second = booking("ACTIVITY", "CANCELLED", MAY_3, null, activity);
        UUID idea = on(null).add();
        UUID third = booking("ACTIVITY", "CANCELLED", null, null, idea);

        assertThat(only(Code.CANCELLED_BOOKING_FOR_PLANNED_ACTIVITY))
                .extracting(Insight::date, Insight::activityIds, Insight::bookingIds)
                .containsExactly(
                        org.assertj.core.groups.Tuple.tuple(MAY_2, List.of(activity), List.of(first, second)),
                        org.assertj.core.groups.Tuple.tuple(null, List.of(idea), List.of(third)));
        assertThat(only(Code.BOOKING_DATE_MISMATCH)).isEmpty();
    }

    @Test
    void aReplacementBookingOrAnActivityNoLongerPlannedSilencesTheCancellation() {
        UUID rebooked = on(MAY_2).add();
        booking("ACTIVITY", "CANCELLED", MAY_2, null, rebooked);
        booking("ACTIVITY", "PLANNED", MAY_2, null, rebooked);
        booking("ACTIVITY", "CANCELLED", MAY_2, null, on(MAY_2).cancelled().add());
        booking("ACTIVITY", "CANCELLED", MAY_2, null, on(MAY_2).completed().add());
        booking("ACTIVITY", "CANCELLED", MAY_2, null, null);

        assertThat(only(Code.CANCELLED_BOOKING_FOR_PLANNED_ACTIVITY)).isEmpty();
    }

    // ---- budget

    @ParameterizedTest
    @CsvSource(nullValues = "none", value = {"none, 5000, false", "1000, 999, false", "1000, 1000, false",
            "1000, 1001, true", "0, 0, false", "0, 1, true"})
    void onlySpendingAboveASetBudgetIsReported(Long set, long total, boolean over) {
        budget = set;
        spent = total;

        assertThat(only(Code.BUDGET_EXCEEDED)).hasSize(over ? 1 : 0);
    }

    @Test
    void theBudgetInsightCarriesTheFiguresInTheTripsCurrency() {
        budget = 10_000L;
        spent = 12_500;

        assertThat(only(Code.BUDGET_EXCEEDED)).singleElement()
                .satisfies(i -> assertThat(i.details())
                        .isEqualTo(new Insight.Budget("EUR", 10_000, 12_500, 2_500)));
    }

    // ---- sizes

    @Test
    void theLargestSupportedTripIsHandled() {
        trip = new TripDates(MAY_1, MAY_1.plusDays(365));
        for (int i = 0; i < 500; i++) {
            UUID id = on(MAY_1.plusDays(i % 366)).from("10:00").to("11:00").at(i % 80, 0).add();
            if (i < 200) {
                booking("ACCOMMODATION", i % 2 == 0 ? "BOOKED" : "CANCELLED", MAY_1, MAY_1.plusDays(1), id);
            }
        }

        InsightsResponse response = evaluate();

        assertThat(response.insights()).hasSize(InsightRules.MAX_INSIGHTS);
        assertThat(response.total()).isGreaterThan(InsightRules.MAX_INSIGHTS);
        assertThat(response.truncated()).isTrue();
    }
}
