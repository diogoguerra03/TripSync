package com.tripsync.itinerary;

import com.tripsync.trip.TripArea;
import com.tripsync.trip.TripChanges;
import com.tripsync.trip.TripDates;
import com.tripsync.trip.TripParticipation;
import com.tripsync.trip.TripService;
import java.time.LocalDate;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.ObjectMapper;

/**
 * Activities of a trip. Every current member, OWNER or MEMBER, may do everything; who created an activity is
 * information, not a permission. A non-member and a missing trip get the same 404, before anything about the body
 * or the activity is looked at.
 *
 * <p>Each write: membership checked without a lock (outsiders never lock, nor have their body parsed), body parsed,
 * then one READ COMMITTED transaction that first takes the trip lock through
 * {@link TripParticipation#lockAsMember} and only then reads or writes activities. So the writes of one trip are
 * serialised with each other and with removal, leaving, date changes and deletion: the version compared, the limit
 * counted, the position chosen and the trip dates validated against are those that hold at commit.
 */
@Service
public class ActivityService {

    /** Maximum activities of a trip, whatever their status or schedule. */
    static final int MAX_ACTIVITIES = 500;

    private final ActivityRepository activities;
    private final TripParticipation participation;
    private final ObjectMapper json;
    private final TransactionTemplate writes;
    private final TripChanges changes;

    ActivityService(ActivityRepository activities, TripParticipation participation, ObjectMapper json,
            PlatformTransactionManager transactions, TripChanges changes) {
        this.activities = activities;
        this.participation = participation;
        this.json = json;
        this.changes = changes;
        this.writes = new TransactionTemplate(transactions);
        this.writes.setIsolationLevel(TransactionDefinition.ISOLATION_READ_COMMITTED);
    }

    /** The whole itinerary, in the order of {@link ActivityRepository#findItinerary}. One statement. */
    List<ActivityRow> list(Jwt jwt, UUID tripId) {
        List<ActivityRow> rows = activities.findItinerary(tripId, TripService.subject(jwt));
        if (rows.isEmpty()) {
            throw TripParticipation.tripNotFound();
        }
        return rows.stream().filter(row -> row.activity() != null).toList();
    }

    ActivityRow create(Jwt jwt, UUID tripId, byte[] body) {
        UUID caller = TripService.subject(jwt);
        participation.requireMember(caller, tripId);
        ActivityDraft draft = ActivityRequest.forCreate(json, body).toNewDraft();
        return writes.execute(status -> {
            TripDates trip = participation.lockAsMember(caller, tripId);
            validate(draft, null, trip);
            if (activities.countByTrip(tripId) >= MAX_ACTIVITIES) {
                throw ActivityConflictException.limitReached();
            }
            Activity saved = activities.save(new Activity(tripId, caller, draft.title(), draft.description(),
                    draft.category(), draft.date(), draft.startTime(), draft.endTime(), draft.locationName(),
                    draft.address(), draft.place(), draft.status(), endOf(tripId, draft)));
            changes.changed(tripId, TripArea.ITINERARY);
            return row(tripId, saved.getId());
        });
    }

    /**
     * Applies a PATCH. Under the lock, in this order: the activity must exist in the trip (404), the version sent
     * must be its version (409, also when the change would be a no-op), the RESULTING activity must be valid (400).
     * A change that changes nothing returns the activity as it is, with version and updatedAt untouched. A new date
     * (or none), or gaining or losing a start time, puts the activity at the end of its day (or of the unscheduled
     * ones); otherwise it keeps its position.
     */
    ActivityRow update(Jwt jwt, UUID tripId, UUID activityId, byte[] body) {
        UUID caller = TripService.subject(jwt);
        participation.requireMember(caller, tripId);
        ActivityRequest request = ActivityRequest.forPatch(json, body);
        return writes.execute(status -> {
            TripDates trip = participation.lockAsMember(caller, tripId);
            Activity current = activities.findByTripIdAndId(tripId, activityId)
                    .orElseThrow(ActivityNotFoundException::new);
            if (current.getVersion() != request.version()) {
                throw ActivityConflictException.changed();
            }
            ActivityDraft before = ActivityDraft.of(current);
            ActivityDraft after = request.applyTo(before);
            validate(after, before.date(), trip);
            if (after.equals(before)) {
                return row(tripId, activityId);
            }
            boolean moves = !Objects.equals(after.date(), before.date())
                    || (after.startTime() == null) != (before.startTime() == null);
            int position = moves ? endOf(tripId, after) : current.getPosition();
            Place place = after.place();
            int changed = activities.updateIfUnchanged(tripId, activityId, request.version(), after.title(),
                    after.description(), after.category().name(), after.date(), after.startTime(), after.endTime(),
                    after.locationName(), after.address(), place == null ? null : place.latitude(),
                    place == null ? null : place.longitude(), place == null ? null : place.source().name(),
                    place == null ? null : place.placeId(), place == null ? null : place.attribution(),
                    after.status().name(), position);
            if (changed != 1) {
                throw ActivityConflictException.changed(); // cannot happen under the lock; never overwrite
            }
            changes.changed(tripId, TripArea.ITINERARY, TripArea.BOOKINGS); // bookings show linked titles
            return row(tripId, activityId);
        });
    }

    /** No version: deleting wins over a concurrent edit, which then finds nothing. */
    void delete(Jwt jwt, UUID tripId, UUID activityId) {
        UUID caller = TripService.subject(jwt);
        participation.requireMember(caller, tripId);
        writes.executeWithoutResult(status -> {
            participation.lockAsMember(caller, tripId);
            if (activities.deleteFromTrip(tripId, activityId) != 1) {
                throw new ActivityNotFoundException();
            }
            changes.changed(tripId, TripArea.ITINERARY, TripArea.BOOKINGS); // linked bookings are unlinked
        });
    }

    /**
     * Puts the activities without a time of one day (or the unscheduled ones) in the order given. Under the lock the
     * ids must be exactly that group's, or nothing is written (409): something was added, removed, moved or given a
     * time since the caller looked. Only positions change; an order that already holds writes nothing. A day outside
     * the trip's dates can be reordered like any other: no activity gets a new date. The last reorder wins.
     */
    void reorder(Jwt jwt, UUID tripId, byte[] body) {
        UUID caller = TripService.subject(jwt);
        participation.requireMember(caller, tripId);
        ActivityOrderRequest request = ActivityOrderRequest.parse(json, body);
        writes.executeWithoutResult(status -> {
            participation.lockAsMember(caller, tripId);
            List<UUID> current = request.date() == null ? activities.findUnscheduledIds(tripId)
                    : activities.findUntimedIdsOn(tripId, request.date());
            List<UUID> wanted = request.activityIds();
            // Neither list repeats an id, so equal sizes and containment mean the same set.
            if (current.size() != wanted.size() || !new HashSet<>(current).containsAll(wanted)) {
                throw ActivityConflictException.itineraryChanged();
            }
            if (current.equals(wanted)) {
                return;
            }
            for (int position = 0; position < wanted.size(); position++) {
                if (activities.setPosition(tripId, wanted.get(position), position) != 1) {
                    throw ActivityConflictException.itineraryChanged(); // cannot happen under the lock
                }
            }
            changes.changed(tripId, TripArea.ITINERARY);
        });
    }

    private static void validate(ActivityDraft draft, LocalDate previousDate, TripDates trip) {
        List<Map<String, String>> errors = draft.problems(previousDate, trip);
        if (!errors.isEmpty()) {
            throw new ActivityValidationException(errors);
        }
    }

    private int endOf(UUID tripId, ActivityDraft draft) {
        return draft.date() == null ? activities.nextUnscheduledPosition(tripId)
                : activities.nextPositionOn(tripId, draft.date());
    }

    private ActivityRow row(UUID tripId, UUID activityId) {
        return activities.findRow(tripId, activityId).orElseThrow(ActivityNotFoundException::new);
    }
}
