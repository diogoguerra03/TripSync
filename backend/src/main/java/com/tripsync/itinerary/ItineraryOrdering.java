package com.tripsync.itinerary;

import com.tripsync.itinerary.ItineraryStops.DayEntry;
import com.tripsync.trip.TripArea;
import com.tripsync.trip.TripChanges;
import com.tripsync.trip.TripParticipation;
import java.time.LocalDate;
import java.util.HashSet;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import java.util.function.Function;
import org.springframework.stereotype.Component;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.ErrorResponseException;

/**
 * The public face of reordering a day, for a caller that decides the order from the day as it is under the trip lock.
 * The same lock, rules and write as {@code PUT /activities/order} (see {@link ActivityService}).
 */
@Component
public class ItineraryOrdering {

    private final ActivityRepository activities;
    private final ItineraryStops itinerary;
    private final TripParticipation participation;
    private final TripChanges changes;
    private final TransactionTemplate writes;

    ItineraryOrdering(ActivityRepository activities, ItineraryStops itinerary, TripParticipation participation,
            TripChanges changes, PlatformTransactionManager transactions) {
        this.activities = activities;
        this.itinerary = itinerary;
        this.participation = participation;
        this.changes = changes;
        this.writes = new TransactionTemplate(transactions);
        this.writes.setIsolationLevel(TransactionDefinition.ISOLATION_READ_COMMITTED);
    }

    /**
     * One transaction that takes the trip lock for the member, hands {@code decide} the activities of the date as
     * {@link ItineraryStops#day} orders them, and writes the order it returns: all the activities without a time of
     * that date. An empty answer writes and announces nothing, as does any exception {@code decide} throws.
     *
     * @return whether anything was written
     */
    public boolean reorder(UUID userId, UUID tripId, LocalDate date,
            Function<List<DayEntry>, Optional<List<UUID>>> decide) {
        return writes.execute(status -> {
            participation.lockAsMember(userId, tripId);
            Optional<List<UUID>> wanted = decide.apply(itinerary.day(userId, tripId, date));
            return wanted.isPresent() && write(activities, changes, tripId,
                    activities.findUntimedIdsOn(tripId, date), wanted.get());
        });
    }

    /** 409 {@code itinerary_changed}, the answer of every reorder that is based on a day that is no longer there. */
    public static ErrorResponseException changed() {
        return ActivityConflictException.itineraryChanged();
    }

    /**
     * Only under the trip lock. The ids wanted must be exactly the group's ({@code current}), or nothing is written;
     * only positions change, and an order that already holds writes and announces nothing.
     */
    static boolean write(ActivityRepository activities, TripChanges changes, UUID tripId, List<UUID> current,
            List<UUID> wanted) {
        // The group repeats no id, so equal sizes and every one of them wanted mean the same ids, each once.
        if (current.size() != wanted.size() || !new HashSet<>(wanted).containsAll(current)) {
            throw ActivityConflictException.itineraryChanged();
        }
        if (current.equals(wanted)) {
            return false;
        }
        for (int position = 0; position < wanted.size(); position++) {
            if (activities.setPosition(tripId, wanted.get(position), position) != 1) {
                throw ActivityConflictException.itineraryChanged(); // cannot happen under the lock
            }
        }
        changes.changed(tripId, TripArea.ITINERARY);
        return true;
    }
}
