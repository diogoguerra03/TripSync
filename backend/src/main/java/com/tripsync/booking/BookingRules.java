package com.tripsync.booking;

import java.time.Duration;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.LocalTime;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;

/**
 * The rules on the RESULT of a create or a PATCH, with no database and no clock.
 *
 * <p><b>Endpoints.</b> A booking has a start and an end endpoint, each a local date, a local time (whole minutes) and
 * an IANA zone name, all optional but tied together:
 * <ul>
 *   <li>a time needs a date of the same endpoint ({@code time_requires_date});</li>
 *   <li>a zone needs a time of the same endpoint ({@code time_zone_requires_time}), so a date-only endpoint has no
 *       zone;</li>
 *   <li>an end endpoint of any kind needs a start DATE ({@code end_requires_start});</li>
 *   <li>a zone is accepted if it is {@code UTC} or an {@code Area/Location} id known to the JDK, other than the
 *       {@code Etc/} and {@code SystemV/} ones; so no offset ({@code +02:00}, {@code UTC+2}), no {@code Z}, no
 *       {@code GMT} and no legacy abbreviation ({@code EST}, {@code CET}), and the match is exact (case included).</li>
 * </ul>
 *
 * <p><b>Daylight saving.</b> No offset is stored, so a local time must name exactly one instant in its zone. An
 * endpoint with date, time and zone is refused when that local time does not exist (the spring gap,
 * {@code nonexistent_local_time}) or exists twice (the autumn overlap, {@code ambiguous_local_time}); the user
 * chooses a time just outside the hour. This applies to each such endpoint on its own.
 *
 * <p><b>Order.</b> Only when nothing above failed, and only when an end is present, the first rule that applies:
 * <ol>
 *   <li>both endpoints have date, time and zone: the end INSTANT must not be before the start instant. A local
 *       arrival that reads earlier than the departure is valid when the instants are ordered (an eastbound-to-westbound
 *       flight);</li>
 *   <li>both have a time and neither has a zone: the end local date-time must not be before the start's;</li>
 *   <li>otherwise (date-only, or zones on one side only, or on one side of differing basis): the end DATE must not
 *       be before the start date. No instant is compared and no duration exists.</li>
 * </ol>
 * A failure is {@code end_before_start} on {@code endDate}.
 *
 * <p><b>Duration.</b> {@link #durationMinutes} exists only in case 1, and may be zero.
 *
 * <p><b>Category.</b> {@code origin} and {@code destination} belong to FLIGHT, TRAIN, BUS and CAR_RENTAL; any value
 * on another category is refused ({@code not_allowed_for_category}), never dropped. A PATCH that changes the category
 * is checked on the merged result, so it fails unless the same request clears the fields; a category change never
 * clears anything silently.
 */
final class BookingRules {

    static final LocalDate MIN_DATE = LocalDate.of(1900, 1, 1);
    static final LocalDate MAX_DATE = LocalDate.of(2200, 12, 31);

    private static final Set<String> ZONES = ZoneId.getAvailableZoneIds();

    private BookingRules() {
    }

    static boolean acceptedZone(String zone) {
        if (zone == null || zone.length() > 64) {
            return false;
        }
        if ("UTC".equals(zone)) {
            return true;
        }
        return zone.indexOf('/') > 0 && !zone.startsWith("Etc/") && !zone.startsWith("SystemV/")
                && ZONES.contains(zone);
    }

    /** All the failures of the cross-field rules for one resulting booking; empty when it is valid. */
    static List<Issue> check(BookingDraft d) {
        List<Issue> issues = new ArrayList<>();
        boolean startOk = endpoint(issues, "start", d.startDate, d.startTime, d.startZone);
        boolean endOk = endpoint(issues, "end", d.endDate, d.endTime, d.endZone);
        if (d.endDate != null && d.startDate == null) {
            issues.add(new Issue("endDate", "end_requires_start", "needs a start date"));
            endOk = false;
        }
        if (startOk && endOk && d.startDate != null && d.endDate != null) {
            if (zoned(d.startDate, d.startTime, d.startZone) && zoned(d.endDate, d.endTime, d.endZone)) {
                if (instant(d.endDate, d.endTime, d.endZone).isBefore(instant(d.startDate, d.startTime, d.startZone))) {
                    issues.add(before());
                }
            } else if (d.startTime != null && d.endTime != null && d.startZone == null && d.endZone == null) {
                if (LocalDateTime.of(d.endDate, d.endTime).isBefore(LocalDateTime.of(d.startDate, d.startTime))) {
                    issues.add(before());
                }
            } else if (d.endDate.isBefore(d.startDate)) {
                issues.add(before());
            }
        }
        if (!d.category.hasRoute()) {
            if (d.origin != null) {
                issues.add(new Issue("origin", "not_allowed_for_category", "is not used by this category"));
            }
            if (d.destination != null) {
                issues.add(new Issue("destination", "not_allowed_for_category", "is not used by this category"));
            }
        }
        return issues;
    }

    /** Minutes from start to end, only when both endpoints have date, time and zone; else null. */
    static Long durationMinutes(LocalDate startDate, LocalTime startTime, String startZone, LocalDate endDate,
            LocalTime endTime, String endZone) {
        if (!zoned(startDate, startTime, startZone) || !zoned(endDate, endTime, endZone)
                || !acceptedZone(startZone) || !acceptedZone(endZone)) {
            return null;
        }
        return Duration.between(instant(startDate, startTime, startZone), instant(endDate, endTime, endZone))
                .toMinutes();
    }

    private static Issue before() {
        return new Issue("endDate", "end_before_start", "must not be before the start");
    }

    private static boolean zoned(LocalDate date, LocalTime time, String zone) {
        return date != null && time != null && zone != null;
    }

    private static ZonedDateTime instant(LocalDate date, LocalTime time, String zone) {
        return ZonedDateTime.of(date, time, ZoneId.of(zone));
    }

    /** @return whether the endpoint is valid on its own */
    private static boolean endpoint(List<Issue> issues, String prefix, LocalDate date, LocalTime time, String zone) {
        boolean ok = true;
        if (date != null && (date.isBefore(MIN_DATE) || date.isAfter(MAX_DATE))) {
            issues.add(new Issue(prefix + "Date", "invalid_date", "is out of range"));
            ok = false;
        }
        if (time != null && date == null) {
            issues.add(new Issue(prefix + "Time", "time_requires_date", "needs a date"));
            ok = false;
        }
        if (zone != null && time == null) {
            issues.add(new Issue(prefix + "TimeZone", "time_zone_requires_time", "needs a time"));
            ok = false;
        }
        if (zone != null && !acceptedZone(zone)) {
            issues.add(new Issue(prefix + "TimeZone", "invalid_time_zone", "must be an IANA zone such as Europe/Lisbon"));
            ok = false;
        }
        if (ok && zoned(date, time, zone)) {
            List<java.time.ZoneOffset> offsets = ZoneId.of(zone).getRules()
                    .getValidOffsets(LocalDateTime.of(date, time));
            if (offsets.isEmpty()) {
                issues.add(new Issue(prefix + "Time", "nonexistent_local_time",
                        "does not exist in that time zone (clocks go forward)"));
                ok = false;
            } else if (offsets.size() > 1) {
                issues.add(new Issue(prefix + "Time", "ambiguous_local_time",
                        "occurs twice in that time zone (clocks go back)"));
                ok = false;
            }
        }
        return ok;
    }
}
