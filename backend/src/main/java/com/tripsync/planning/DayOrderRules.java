package com.tripsync.planning;

import com.tripsync.itinerary.ItineraryOrdering;
import com.tripsync.itinerary.ItineraryStops.DayEntry;
import com.tripsync.planning.DayOrderSuggestion.Excluded;
import com.tripsync.planning.DayOrderSuggestion.Method;
import com.tripsync.planning.DayOrderSuggestion.Reason;
import com.tripsync.planning.DayOrderSuggestion.Status;
import com.tripsync.planning.DayOrderSuggestion.Why;
import com.tripsync.routing.Point;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.stream.Collectors;

/**
 * What may move on a day and what the answer is, from what is stored and nothing else.
 *
 * <p>A day shows its timed activities first, by time, then those without a time in their manual order; only the latter
 * can be reordered. Of those, the planned ones move; completed and cancelled ones keep their exact places in the
 * list. The path measured starts at the last timed activity (cancelled ones aside), if there is one, and goes through
 * the activities without a time in order, completed ones included, cancelled ones not, as routing pairs them. The
 * earlier legs between timed activities cannot change and are not counted. If any point of that path has no
 * coordinates, no order is suggested: a saving over part of a path would not be a saving. Nor if one of its points
 * is transport, the timed start included: its one position does not say where the traveller is afterwards.
 */
final class DayOrderRules {

    /** A suggestion has to save at least this much, and at least this share: straight lines are rough. */
    static final long MIN_SAVED_METERS = 300;
    static final int MIN_SAVED_PERCENT = 10;
    static final String STRAIGHT_LINE = "STRAIGHT_LINE";

    private DayOrderRules() {
    }

    /** Whether the activity can be asked to start the order: planned and without a time. */
    static boolean canMove(DayEntry a) {
        return a.startTime() == null && a.planned();
    }

    /**
     * @param day the activities of that date in itinerary order, cancelled ones included
     * @param startActivityId one that {@link #canMove} accepts, to come first among those that move; or null
     */
    static DayOrderSuggestion suggest(LocalDate date, List<DayEntry> day, UUID startActivityId) {
        List<DayEntry> untimed = untimed(day);
        DayEntry anchor = anchor(day);
        List<DayEntry> movable = untimed.stream().filter(DayOrderRules::canMove).toList();
        List<DayEntry> onPath = path(anchor, untimed);
        List<UUID> currentIds = untimed.stream().map(DayEntry::id).toList();

        Block block = block(movable, onPath);
        if (block != null) {
            return answer(date, day, anchor, currentIds, Status.NOT_APPLICABLE, block.reason(), block.activityIds(),
                    null, currentIds, null, null);
        }

        List<Point> places = new ArrayList<>();
        for (DayEntry a : onPath) {
            places.add(a != anchor && canMove(a) ? null : point(a));
        }
        OpenPath path = new OpenPath(places, movable.stream().map(DayOrderRules::point).toList());
        int[] asIs = new int[movable.size()];
        int first = -1;
        for (int i = 0; i < asIs.length; i++) {
            asIs[i] = i;
            if (movable.get(i).id().equals(startActivityId)) {
                first = i;
            }
        }
        long current = path.length(asIs);
        int[] order = path.shortest(first);
        long best = path.length(order);
        Method method = path.exact() ? Method.EXACT : Method.HEURISTIC;

        // A required start can make every order longer than the present one: never offer a worse one.
        Reason none = best >= current ? Reason.NO_SHORTER_ORDER
                : worthwhile(current, best) ? null : Reason.SAVING_TOO_SMALL;
        if (none != null) {
            return answer(date, day, anchor, currentIds, Status.NO_IMPROVEMENT, none, List.of(), method, currentIds,
                    current, current);
        }
        List<UUID> proposed = new ArrayList<>(untimed.size());
        int next = 0;
        for (DayEntry a : untimed) {
            proposed.add(canMove(a) ? movable.get(order[next++]).id() : a.id());
        }
        return answer(date, day, anchor, currentIds, Status.SUGGESTED, null, List.of(), method, proposed, current,
                best);
    }

    /**
     * Whether an order may be applied to the day as it is now. Decided under the trip lock, in this order: an order
     * that already holds is left alone whatever the snapshot says; otherwise the snapshot has to be the day, id and
     * version in itinerary order, and the order has to be one a suggestion could have made: exactly the activities
     * without a time, completed and cancelled ones in their places, on a day that can be optimized, and shorter by
     * enough. It need not be the very order suggested.
     *
     * @return the order to write, or empty when the day is already in it
     * @throws org.springframework.web.ErrorResponseException 409 itinerary_changed for a stale snapshot, 400 for an
     *         order that breaks these rules
     */
    static Optional<List<UUID>> application(List<DayEntry> day, List<UUID> wanted,
            List<DayOrderSuggestion.Version> snapshot) {
        List<DayEntry> untimed = untimed(day);
        if (untimed.stream().map(DayEntry::id).toList().equals(wanted)) {
            return Optional.empty();
        }
        if (!snapshot(day).equals(snapshot)) {
            throw ItineraryOrdering.changed();
        }
        Map<UUID, DayEntry> byId = untimed.stream().collect(Collectors.toMap(DayEntry::id, a -> a));
        if (wanted.size() != untimed.size() || !new HashSet<>(wanted).containsAll(byId.keySet())) {
            throw DayOrderException.invalid("activityIds", "must be exactly the activities without a time of the day");
        }
        for (int i = 0; i < untimed.size(); i++) {
            if (!canMove(untimed.get(i)) && !untimed.get(i).id().equals(wanted.get(i))) {
                throw DayOrderException.invalid("activityIds", "must not move a completed or cancelled activity");
            }
        }
        DayEntry anchor = anchor(day);
        List<DayEntry> onPath = path(anchor, untimed);
        if (block(untimed.stream().filter(DayOrderRules::canMove).toList(), onPath) != null) {
            throw DayOrderException.invalid("activityIds", "cannot be applied: this day has no optimization");
        }
        long current = meters(onPath);
        long proposed = meters(path(anchor, wanted.stream().map(byId::get).toList()));
        if (proposed >= current || !worthwhile(current, proposed)) {
            throw DayOrderException.invalid("activityIds", "is not shorter by enough than the present order");
        }
        return Optional.of(wanted);
    }

    private static List<DayEntry> untimed(List<DayEntry> day) {
        return day.stream().filter(a -> a.startTime() == null).toList();
    }

    /** The last timed activity that is not cancelled, where the path starts; or null. */
    private static DayEntry anchor(List<DayEntry> day) {
        return day.stream()
                .filter(a -> a.startTime() != null && !a.cancelled())
                .reduce((earlier, later) -> later)
                .orElse(null);
    }

    private static List<DayEntry> path(DayEntry anchor, List<DayEntry> untimedInOrder) {
        List<DayEntry> onPath = new ArrayList<>();
        if (anchor != null) {
            onPath.add(anchor);
        }
        untimedInOrder.stream().filter(a -> !a.cancelled()).forEach(onPath::add);
        return onPath;
    }

    private record Block(Reason reason, List<UUID> activityIds) {
    }

    /** Why the day cannot be optimized at all, or null. */
    private static Block block(List<DayEntry> movable, List<DayEntry> onPath) {
        if (movable.size() < 2) {
            return new Block(Reason.NOTHING_TO_REORDER, List.of());
        }
        if (onPath.stream().anyMatch(DayEntry::transport)) {
            return new Block(Reason.TRANSPORT_ACTIVITY,
                    onPath.stream().filter(DayEntry::transport).map(DayEntry::id).toList());
        }
        if (onPath.stream().anyMatch(a -> a.latitude() == null)) {
            return new Block(Reason.MISSING_LOCATION,
                    onPath.stream().filter(a -> a.latitude() == null).map(DayEntry::id).toList());
        }
        return null;
    }

    private static boolean worthwhile(long current, long proposed) {
        long saved = current - proposed;
        return saved >= MIN_SAVED_METERS && saved * 100 >= MIN_SAVED_PERCENT * current;
    }

    /** The length of a path whose points all have coordinates, in the same whole-metre legs as {@link OpenPath}. */
    private static long meters(List<DayEntry> onPath) {
        long sum = 0;
        for (int i = 1; i < onPath.size(); i++) {
            sum += Math.round(point(onPath.get(i - 1)).metersTo(point(onPath.get(i))));
        }
        return sum;
    }

    private static List<DayOrderSuggestion.Version> snapshot(List<DayEntry> day) {
        return day.stream().map(a -> new DayOrderSuggestion.Version(a.id(), a.version())).toList();
    }

    private static Point point(DayEntry a) {
        return Point.of(a.latitude(), a.longitude());
    }

    private static DayOrderSuggestion answer(LocalDate date, List<DayEntry> day, DayEntry anchor,
            List<UUID> currentIds, Status status, Reason reason, List<UUID> blocking, Method method,
            List<UUID> proposedIds, Long current, Long proposed) {
        Long saved = current == null ? null : current - proposed;
        Double percent = current == null ? null : current == 0 ? 0.0 : Math.round(saved * 1000.0 / current) / 10.0;
        List<Excluded> excluded = new ArrayList<>();
        for (DayEntry a : day) {
            Why why = a.cancelled() ? Why.CANCELLED
                    : a.startTime() != null ? Why.TIMED
                    : !a.planned() ? Why.COMPLETED
                    : a.transport() ? Why.TRANSPORT
                    : a.latitude() == null ? Why.NO_LOCATION
                    : null;
            if (why != null) {
                excluded.add(new Excluded(a.id(), why));
            }
        }
        return new DayOrderSuggestion(date, status, reason, blocking, anchor == null ? null : anchor.id(), method,
                currentIds,
                List.copyOf(proposedIds), current, proposed, saved, percent, STRAIGHT_LINE, List.copyOf(excluded),
                snapshot(day));
    }
}
