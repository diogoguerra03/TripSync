package com.tripsync.itinerary;

import com.tripsync.trip.TripArea;
import com.tripsync.trip.TripChanges;
import com.tripsync.trip.TripDates;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

/**
 * The public face of adding several activities at once, for a caller that has taken the trip lock
 * ({@code TripParticipation.lockAsMember}) in its own transaction. The same limit and rules as creating one activity
 * (see {@link ActivityService}); all of them or, through the caller's transaction, none, and one announcement.
 */
@Component
public class ItineraryAdditions {

    /** A planned activity without a time, at a place. {@code category} is the name of an activity category. */
    public record Addition(LocalDate date, String name, String category, Place place) {

        @Override
        public String toString() {
            return "Addition[redacted]";
        }
    }

    private final ActivityRepository activities;
    private final TripChanges changes;

    ItineraryAdditions(ActivityRepository activities, TripChanges changes) {
        this.activities = activities;
        this.changes = changes;
    }

    /**
     * Appends each addition after what its day already has, in the order given. Nothing existing is touched.
     *
     * @param userId a member, as established under the lock; becomes the author
     * @param trip the trip's dates as read under the lock
     * @return the new activities' ids, in the order given
     */
    @Transactional(propagation = Propagation.MANDATORY)
    public List<UUID> append(UUID userId, UUID tripId, TripDates trip, List<Addition> additions) {
        if (activities.countByTrip(tripId) + additions.size() > ActivityService.MAX_ACTIVITIES) {
            throw ActivityConflictException.limitReached();
        }
        List<UUID> ids = new ArrayList<>();
        for (Addition addition : additions) {
            ActivityDraft draft = new ActivityDraft(addition.name(), null,
                    ActivityCategory.valueOf(addition.category()), addition.date(), null, null, addition.name(), null,
                    addition.place(), ActivityStatus.PLANNED);
            List<Map<String, String>> errors = draft.problems(null, trip);
            if (!errors.isEmpty()) {
                throw new ActivityValidationException(errors);
            }
            ids.add(activities.save(new Activity(tripId, userId, draft.title(), null, draft.category(), draft.date(),
                    null, null, draft.locationName(), null, draft.place(), draft.status(),
                    activities.nextPositionOn(tripId, draft.date()))).getId());
        }
        changes.changed(tripId, TripArea.ITINERARY);
        return ids;
    }
}
