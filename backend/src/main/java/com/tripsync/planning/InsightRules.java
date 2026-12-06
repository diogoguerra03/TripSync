package com.tripsync.planning;

import com.tripsync.booking.BookingDates;
import com.tripsync.itinerary.ActivityTimes;
import com.tripsync.itinerary.ItineraryStops.Scheduled;
import com.tripsync.planning.Insight.Code;
import com.tripsync.routing.Point;
import com.tripsync.trip.TripDates;
import java.time.Duration;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.EnumMap;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.UUID;
import java.util.stream.IntStream;

/**
 * The insights of a trip, from what is stored and nothing else: no database, clock, provider or randomness, so the
 * same trip always gives the same answer. Past days are judged like any other.
 *
 * <p>Two rules hold everywhere. Cancelled activities and bookings are ignored (except to report a cancelled booking
 * whose activity is still planned). An insight about activities needs at least one of them to be PLANNED: what is
 * completed cannot be changed any more.
 *
 * <p>Activity times are the destination's wall clock without a zone, and booking times carry their own zones, so the
 * two are never compared: bookings are matched by calendar date only.
 */
final class InsightRules {

    /** Straight line; the walking limit of routing by default. Strictly farther is reported. */
    static final int LONG_DISTANCE_METERS = 30_000;
    static final int MAX_INSIGHTS = 200;

    private static final String CANCELLED = "CANCELLED";
    private static final String ACCOMMODATION = "ACCOMMODATION";
    private static final String CAR_RENTAL = "CAR_RENTAL";
    /** Journeys that can take the place of a night's stay. */
    private static final Set<String> JOURNEYS = Set.of("FLIGHT", "TRAIN", "BUS");
    /** Categories whose booking fills every day from its start to its end. */
    private static final Set<String> LASTING = Set.of("ACTIVITY", "OTHER");
    /** Categories whose booking without an end date may well go on past its start date. */
    private static final Set<String> OPEN_ENDED = Set.of(ACCOMMODATION, CAR_RENTAL, "FLIGHT", "TRAIN", "BUS");

    /**
     * @param budgetMinor null without a budget
     * @param activities  in itinerary order (see the activity repository)
     * @param bookings    in their stable order
     */
    record Input(TripDates trip, String currency, Long budgetMinor, long spentMinor, List<Scheduled> activities,
            List<BookingDates> bookings) {
    }

    private InsightRules() {
    }

    static InsightsResponse evaluate(Input in) {
        List<Insight> found = new ArrayList<>();
        List<Scheduled> active = in.activities().stream().filter(a -> !a.cancelled()).toList();
        List<BookingDates> booked = in.bookings().stream().filter(b -> !CANCELLED.equals(b.status())).toList();
        budget(in, found);
        outsideTrip(in.trip(), active, found);
        linked(in, booked, found);
        overlaps(active, found);
        nightsWithoutAccommodation(in.trip(), booked, found);
        emptyDays(in.trip(), active, booked, found);
        withoutLocation(in.trip(), active, found);
        longDistances(active, found);
        // A stable sort: within a code and a day, the order they were found in.
        found.sort(Comparator.comparing(Insight::code)
                .thenComparing(InsightRules::firstDay, Comparator.nullsLast(Comparator.naturalOrder())));
        boolean truncated = found.size() > MAX_INSIGHTS;
        return new InsightsResponse(truncated ? shared(found) : List.copyOf(found), found.size(), truncated);
    }

    /**
     * Cuts a long list to the limit without losing a whole code: the codes take turns, each giving its first ones,
     * and what is kept stays in its order.
     */
    private static List<Insight> shared(List<Insight> sorted) {
        Map<Code, Integer> seen = new EnumMap<>(Code.class);
        int[] turn = new int[sorted.size()];
        for (int i = 0; i < turn.length; i++) {
            turn[i] = seen.merge(sorted.get(i).code(), 1, Integer::sum);
        }
        return IntStream.range(0, turn.length)
                .boxed()
                .sorted(Comparator.comparingInt(i -> turn[i])) // stable: ties stay in code order
                .limit(MAX_INSIGHTS)
                .sorted()
                .map(sorted::get)
                .toList();
    }

    private static LocalDate firstDay(Insight insight) {
        if (insight.date() != null) {
            return insight.date();
        }
        return insight.dates().isEmpty() ? null : insight.dates().getFirst();
    }

    /** As the finance summary: over budget only when spending is more than the budget, in the trip's currency. */
    private static void budget(Input in, List<Insight> found) {
        if (in.budgetMinor() != null && in.spentMinor() > in.budgetMinor()) {
            found.add(insight(Code.BUDGET_EXCEEDED, null, List.of(), List.of(), List.of(), new Insight.Budget(
                    in.currency(), in.budgetMinor(), in.spentMinor(), in.spentMinor() - in.budgetMinor())));
        }
    }

    /** Possible when the trip's dates moved after the activity was dated. One insight per day. */
    private static void outsideTrip(TripDates trip, List<Scheduled> active, List<Insight> found) {
        Map<LocalDate, List<UUID>> byDay = new TreeMap<>();
        active.stream()
                .filter(a -> a.planned() && a.date() != null && !within(trip, a.date()))
                .forEach(a -> byDay.computeIfAbsent(a.date(), d -> new ArrayList<>()).add(a.id()));
        byDay.forEach((day, ids) -> found.add(
                insight(Code.ACTIVITY_OUTSIDE_TRIP_DATES, day, List.of(), ids, List.of(), null)));
    }

    /** What bookings say about the planned activities they are linked to. */
    private static void linked(Input in, List<BookingDates> booked, List<Insight> found) {
        Map<UUID, Scheduled> planned = new LinkedHashMap<>();
        in.activities().stream().filter(Scheduled::planned).forEach(a -> planned.put(a.id(), a));
        Set<UUID> stillBooked = new HashSet<>();
        booked.stream().filter(b -> b.activityId() != null).forEach(b -> stillBooked.add(b.activityId()));
        Map<UUID, List<UUID>> cancelled = new HashMap<>();
        for (BookingDates b : in.bookings()) {
            if (CANCELLED.equals(b.status()) && b.activityId() != null && !stillBooked.contains(b.activityId())) {
                cancelled.computeIfAbsent(b.activityId(), id -> new ArrayList<>()).add(b.id());
            }
        }
        planned.values().forEach(a -> {
            List<UUID> bookings = cancelled.get(a.id());
            if (bookings != null) {
                found.add(insight(Code.CANCELLED_BOOKING_FOR_PLANNED_ACTIVITY, a.date(), List.of(), List.of(a.id()),
                        bookings, null));
            }
        });
        for (BookingDates b : booked) {
            Scheduled a = b.activityId() == null ? null : planned.get(b.activityId());
            if (a != null && a.date() != null && b.startDate() != null && !datesAgree(a, b)) {
                found.add(insight(Code.BOOKING_DATE_MISMATCH, a.date(), List.of(), List.of(a.id()), List.of(b.id()),
                        new Insight.BookingDateMismatch(a.date(), b.startDate(), b.endDate())));
            }
        }
    }

    /**
     * Whether the days the activity covers meet the days the booking covers. The booking's two dates are local to
     * different places and may read backwards (a flight across the date line), so their order is not assumed.
     */
    private static boolean datesAgree(Scheduled a, BookingDates b) {
        LocalDate first = b.startDate();
        LocalDate last = b.endDate();
        if (last == null) {
            // How long it goes on is unknown: only an activity entirely before it certainly disagrees.
            last = OPEN_ENDED.contains(b.category()) ? LocalDate.MAX : first;
        } else if (last.isBefore(first)) {
            last = first;
            first = b.endDate();
        }
        LocalDate activityLast = a.startTime() == null || a.endTime() == null ? a.date()
                : ActivityTimes.end(a.date(), a.startTime(), a.endTime()).minusNanos(1).toLocalDate(); // not 00:00
        return !a.date().isAfter(last) && !activityLast.isBefore(first);
    }

    /**
     * An activity that starts before an earlier one has ended, across midnight too. Like the route warnings, only an
     * activity with an end time can be overlapped, and touching is not overlapping. Each activity is reported against
     * at most one earlier one: the planned one that ends last, if it is still going, else (for a planned activity)
     * the completed one that is. One difference from the route warnings: they follow the itinerary order, so of two
     * that start together they miss the overlap when the one without an end comes first; here it is always reported.
     */
    private static void overlaps(List<Scheduled> active, List<Insight> found) {
        record Timed(Scheduled activity, LocalDateTime starts, LocalDateTime ends) {
        }
        List<Timed> timed = active.stream()
                .filter(a -> a.date() != null && a.startTime() != null)
                .map(a -> new Timed(a, a.date().atTime(a.startTime()), a.endTime() == null ? null
                        : ActivityTimes.end(a.date(), a.startTime(), a.endTime())))
                // Among those that start together, the longest first, so that the others are seen to start in it.
                .sorted(Comparator.comparing(Timed::starts)
                        .thenComparing(Timed::ends, Comparator.nullsLast(Comparator.reverseOrder())))
                .toList();
        Timed any = null; // ends last of all so far
        Timed planned = null; // ends last of the planned ones so far
        for (Timed next : timed) {
            // A clash with a planned one is the one that can be resolved; two completed ones are never compared.
            Timed before = planned != null && next.starts().isBefore(planned.ends()) ? planned
                    : next.activity().planned() ? any : null;
            if (before != null && next.starts().isBefore(before.ends())) {
                found.add(insight(Code.OVERLAPPING_ACTIVITIES, next.activity().date(), List.of(),
                        List.of(before.activity().id(), next.activity().id()), List.of(), new Insight.Overlap(
                                before.ends(), next.starts(),
                                Duration.between(next.starts(), before.ends()).toMinutes())));
            }
            if (next.ends() != null) {
                if (any == null || next.ends().isAfter(any.ends())) {
                    any = next;
                }
                if (next.activity().planned() && (planned == null || next.ends().isAfter(planned.ends()))) {
                    planned = next;
                }
            }
        }
    }

    /**
     * Only for a trip that records its stays here: at least one accommodation booking, and every one of them with both
     * dates (otherwise what they cover is unknown). A night on a booked flight, train or bus needs no stay.
     */
    private static void nightsWithoutAccommodation(TripDates trip, List<BookingDates> booked, List<Insight> found) {
        List<BookingDates> stays = booked.stream().filter(b -> ACCOMMODATION.equals(b.category())).toList();
        if (stays.isEmpty() || stays.stream().anyMatch(b -> b.startDate() == null || b.endDate() == null)) {
            return;
        }
        List<BookingDates> journeys = booked.stream().filter(b -> JOURNEYS.contains(b.category())).toList();
        List<LocalDate> nights = trip.startDate().datesUntil(trip.endDate())
                .filter(night -> stays.stream().noneMatch(b -> covers(b, night)
                        // Entered with the same day twice: that day's night.
                        || (!b.endDate().isAfter(b.startDate()) && night.equals(b.startDate()))))
                .filter(night -> journeys.stream().noneMatch(b -> covers(b, night)))
                .toList();
        if (!nights.isEmpty()) {
            found.add(insight(Code.NIGHTS_WITHOUT_ACCOMMODATION, null, nights, List.of(), List.of(), null));
        }
    }

    /** The night that follows {@code day} is between the booking's dates. */
    private static boolean covers(BookingDates b, LocalDate day) {
        return b.startDate() != null && b.endDate() != null && !day.isBefore(b.startDate())
                && day.isBefore(b.endDate());
    }

    /**
     * Only once something is scheduled on a day of the trip (an empty plan needs no list of its days). A day on which
     * a booking starts or ends is not empty, except for stays and car rentals, which span days without filling them.
     * An activity or other booking also fills the days between (a tour, a cruise); a journey does not, as one booking
     * may hold both the way there and the way back.
     */
    private static void emptyDays(TripDates trip, List<Scheduled> active, List<BookingDates> booked,
            List<Insight> found) {
        Set<LocalDate> filled = new HashSet<>();
        active.stream().filter(a -> a.date() != null && within(trip, a.date())).forEach(a -> filled.add(a.date()));
        if (filled.isEmpty()) {
            return;
        }
        for (BookingDates b : booked) {
            if (!ACCOMMODATION.equals(b.category()) && !CAR_RENTAL.equals(b.category())) {
                if (b.startDate() != null) {
                    filled.add(b.startDate());
                }
                if (b.endDate() != null) {
                    filled.add(b.endDate());
                }
            }
        }
        List<BookingDates> lasting = booked.stream()
                .filter(b -> LASTING.contains(b.category()) && b.startDate() != null && b.endDate() != null)
                .toList();
        List<LocalDate> empty = trip.startDate().datesUntil(trip.endDate().plusDays(1))
                .filter(day -> !filled.contains(day))
                .filter(day -> lasting.stream()
                        .noneMatch(b -> !day.isBefore(b.startDate()) && !day.isAfter(b.endDate())))
                .toList();
        if (!empty.isEmpty()) {
            found.add(insight(Code.EMPTY_DAYS, null, empty, List.of(), List.of(), null));
        }
    }

    /** Planned activities on a day of the trip with no position on the map. The unscheduled ones are only ideas. */
    private static void withoutLocation(TripDates trip, List<Scheduled> active, List<Insight> found) {
        Map<LocalDate, List<UUID>> byDay = new TreeMap<>();
        active.stream()
                .filter(a -> a.planned() && a.date() != null && within(trip, a.date()) && a.latitude() == null)
                .forEach(a -> byDay.computeIfAbsent(a.date(), d -> new ArrayList<>()).add(a.id()));
        byDay.forEach((day, ids) -> found.add(
                insight(Code.ACTIVITIES_WITHOUT_LOCATION, day, List.of(), ids, List.of(), null)));
    }

    /**
     * Consecutive activities of one day, paired as routing pairs them (one without a location breaks the chain). Not
     * reported next to a transport activity, which is there to cover a distance.
     */
    private static void longDistances(List<Scheduled> active, List<Insight> found) {
        for (int i = 0; i + 1 < active.size(); i++) {
            Scheduled from = active.get(i);
            Scheduled to = active.get(i + 1);
            if (from.date() == null || !from.date().equals(to.date()) || from.latitude() == null
                    || to.latitude() == null || from.transport() || to.transport()
                    || !(from.planned() || to.planned())) {
                continue;
            }
            double meters = Point.of(from.latitude(), from.longitude())
                    .metersTo(Point.of(to.latitude(), to.longitude()));
            if (meters > LONG_DISTANCE_METERS) {
                found.add(insight(Code.LONG_DISTANCE_BETWEEN_ACTIVITIES, from.date(), List.of(),
                        List.of(from.id(), to.id()), List.of(),
                        new Insight.LongDistance(Math.round(meters), LONG_DISTANCE_METERS, "STRAIGHT_LINE")));
            }
        }
    }

    private static boolean within(TripDates trip, LocalDate day) {
        return !day.isBefore(trip.startDate()) && !day.isAfter(trip.endDate());
    }

    private static Insight insight(Code code, LocalDate date, List<LocalDate> dates, List<UUID> activityIds,
            List<UUID> bookingIds, Insight.Details details) {
        return new Insight(code, code.severity, date, List.copyOf(dates), List.copyOf(activityIds),
                List.copyOf(bookingIds), details);
    }
}
