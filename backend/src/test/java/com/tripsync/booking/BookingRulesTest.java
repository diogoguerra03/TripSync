package com.tripsync.booking;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.LocalDate;
import java.time.LocalTime;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

/** The time, zone, order and category rules, with no database. */
class BookingRulesTest {

    private static BookingDraft flight() {
        BookingDraft d = new BookingDraft();
        d.category = BookingCategory.FLIGHT;
        d.title = "t";
        return d;
    }

    private static BookingDraft with(String sd, String st, String sz, String ed, String et, String ez) {
        BookingDraft d = flight();
        d.startDate = sd == null ? null : LocalDate.parse(sd);
        d.startTime = st == null ? null : LocalTime.parse(st);
        d.startZone = sz;
        d.endDate = ed == null ? null : LocalDate.parse(ed);
        d.endTime = et == null ? null : LocalTime.parse(et);
        d.endZone = ez;
        return d;
    }

    private static List<String> codes(BookingDraft d) {
        return BookingRules.check(d).stream().map(i -> i.field() + ":" + i.code()).toList();
    }

    @Test
    void anUndatedBookingAndADateOnlyOneAreValid() {
        assertThat(codes(flight())).isEmpty();
        assertThat(codes(with("2027-05-01", null, null, "2027-05-03", null, null))).isEmpty();
        assertThat(codes(with("2027-05-01", null, null, "2027-05-01", null, null))).isEmpty();
    }

    @Test
    void aTimeNeedsADateAZoneNeedsATimeAndAnEndNeedsAStartDate() {
        assertThat(codes(with(null, "10:00", null, null, null, null))).containsExactly("startTime:time_requires_date");
        assertThat(codes(with("2027-05-01", null, "Europe/Lisbon", null, null, null)))
                .containsExactly("startTimeZone:time_zone_requires_time");
        assertThat(codes(with(null, null, null, "2027-05-02", null, null))).containsExactly("endDate:end_requires_start");
        assertThat(codes(with("2027-05-01", null, null, null, "10:00", null))).containsExactly("endTime:time_requires_date");
        assertThat(codes(with(null, null, null, null, "10:00", null)))
                .containsExactlyInAnyOrder("endTime:time_requires_date");
    }

    @ParameterizedTest
    @ValueSource(strings = {"+02:00", "UTC+2", "Z", "GMT", "EST", "CET", "Etc/UTC", "Etc/GMT+2", "europe/lisbon",
        "Europe/Nowhere", "Europe/Lisbon ", "", "SystemV/AST4"})
    void onlyIanaRegionZonesAndUtcAreAccepted(String zone) {
        assertThat(BookingRules.acceptedZone(zone)).isFalse();
    }

    @ParameterizedTest
    @ValueSource(strings = {"UTC", "Europe/Lisbon", "America/Argentina/Buenos_Aires", "Asia/Tokyo", "America/New_York"})
    void theseZonesAreAccepted(String zone) {
        assertThat(BookingRules.acceptedZone(zone)).isTrue();
    }

    @Test
    void anEastToWestFlightThatLandsEarlierOnTheClockIsValidAndHasADuration() {
        // Tokyo 10:00 (01:00 UTC) -> Los Angeles 04:00 the same calendar day (11:00 UTC): 10 hours
        BookingDraft d = with("2027-05-01", "10:00", "Asia/Tokyo", "2027-05-01", "04:00", "America/Los_Angeles");
        assertThat(codes(d)).isEmpty();
        assertThat(BookingRules.durationMinutes(d.startDate, d.startTime, d.startZone, d.endDate, d.endTime,
                d.endZone)).isEqualTo(600L);
    }

    @Test
    void anEndInstantBeforeTheStartInstantIsRefusedEvenWhenTheClockReadsLater() {
        // Lisbon 10:00 is 09:00 UTC; Tokyo 17:00 is 08:00 UTC (before), Tokyo 18:00 is 09:00 UTC (equal)
        assertThat(codes(with("2027-05-01", "10:00", "Europe/Lisbon", "2027-05-01", "17:00", "Asia/Tokyo")))
                .containsExactly("endDate:end_before_start");
        assertThat(codes(with("2027-05-01", "10:00", "Europe/Lisbon", "2027-05-01", "18:00", "Asia/Tokyo"))).isEmpty();
    }

    @Test
    void anEqualInstantIsValidWithZeroDuration() {
        BookingDraft d = with("2027-05-01", "10:00", "Europe/Lisbon", "2027-05-01", "10:00", "Europe/Lisbon");
        assertThat(codes(d)).isEmpty();
        assertThat(BookingRules.durationMinutes(d.startDate, d.startTime, d.startZone, d.endDate, d.endTime,
                d.endZone)).isZero();
    }

    @Test
    void withoutZonesTheLocalDateTimesAreComparedAndWithOneZoneOnlyTheDates() {
        assertThat(codes(with("2027-05-01", "10:00", null, "2027-05-01", "09:00", null)))
                .containsExactly("endDate:end_before_start");
        assertThat(codes(with("2027-05-01", "10:00", null, "2027-05-01", "10:00", null))).isEmpty();
        // one side zoned: not comparable, only the dates; and no duration
        BookingDraft mixed = with("2027-05-01", "10:00", "Europe/Lisbon", "2027-05-01", "09:00", null);
        assertThat(codes(mixed)).isEmpty();
        assertThat(BookingRules.durationMinutes(mixed.startDate, mixed.startTime, mixed.startZone, mixed.endDate,
                mixed.endTime, mixed.endZone)).isNull();
        assertThat(codes(with("2027-05-02", "10:00", "Europe/Lisbon", "2027-05-01", "18:00", null)))
                .containsExactly("endDate:end_before_start");
        // a date-only side with a timed one: dates only
        assertThat(codes(with("2027-05-01", "23:00", null, "2027-05-01", null, null))).isEmpty();
        assertThat(codes(with("2027-05-02", null, null, "2027-05-01", null, null)))
                .containsExactly("endDate:end_before_start");
    }

    @Test
    void aLocalTimeInTheSpringGapDoesNotExist() {
        // Europe/Lisbon: 2027-03-28 01:00 -> 02:00 (clocks go forward)
        assertThat(codes(with("2027-03-28", "01:30", "Europe/Lisbon", null, null, null)))
                .containsExactly("startTime:nonexistent_local_time");
        assertThat(codes(with("2027-03-28", "00:59", "Europe/Lisbon", null, null, null))).isEmpty();
        assertThat(codes(with("2027-03-28", "02:00", "Europe/Lisbon", null, null, null))).isEmpty();
    }

    @Test
    void aLocalTimeInTheAutumnOverlapIsAmbiguous() {
        // Europe/Lisbon: 2027-10-31 02:00 -> 01:00 (clocks go back): 01:00..01:59 happens twice
        assertThat(codes(with("2027-10-31", "01:30", "Europe/Lisbon", null, null, null)))
                .containsExactly("startTime:ambiguous_local_time");
        assertThat(codes(with("2027-10-31", "00:59", "Europe/Lisbon", null, null, null))).isEmpty();
        assertThat(codes(with("2027-10-31", "02:00", "Europe/Lisbon", null, null, null))).isEmpty();
        assertThat(codes(with("2027-05-01", "10:00", "Europe/Lisbon", "2027-10-31", "01:30", "Europe/Lisbon")))
                .containsExactly("endTime:ambiguous_local_time");
    }

    @Test
    void theSameLocalTimeWithoutAZoneIsNotChecked() {
        assertThat(codes(with("2027-03-28", "01:30", null, null, null, null))).isEmpty();
    }

    @Test
    void dateRangeIsLimited() {
        assertThat(codes(with("1899-12-31", null, null, null, null, null))).containsExactly("startDate:invalid_date");
        assertThat(codes(with("2201-01-01", null, null, null, null, null))).containsExactly("startDate:invalid_date");
    }

    @Test
    void routeFieldsBelongToJourneyCategoriesOnly() {
        for (BookingCategory category : BookingCategory.values()) {
            BookingDraft d = flight();
            d.category = category;
            d.origin = "A";
            d.destination = "B";
            if (category.hasRoute()) {
                assertThat(codes(d)).as(category.name()).isEmpty();
            } else {
                assertThat(codes(d)).as(category.name()).containsExactlyInAnyOrder(
                        "destination:not_allowed_for_category", "origin:not_allowed_for_category");
            }
        }
        assertThat(BookingCategory.values()).filteredOn(BookingCategory::hasRoute)
                .containsExactly(BookingCategory.FLIGHT, BookingCategory.TRAIN, BookingCategory.BUS,
                        BookingCategory.CAR_RENTAL);
    }

    @Test
    void aDurationNeedsBothEndpointsToBeComplete() {
        assertThat(BookingRules.durationMinutes(LocalDate.parse("2027-05-01"), LocalTime.of(10, 0), "Europe/Lisbon",
                LocalDate.parse("2027-05-01"), null, null)).isNull();
        assertThat(BookingRules.durationMinutes(null, null, null, null, null, null)).isNull();
    }
}
