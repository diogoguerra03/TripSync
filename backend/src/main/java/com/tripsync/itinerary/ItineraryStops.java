package com.tripsync.itinerary;

import com.tripsync.trip.TripParticipation;
import java.time.LocalDate;
import java.time.LocalTime;
import java.util.List;
import java.util.UUID;
import org.springframework.stereotype.Component;

/**
 * The public face of the itinerary for routing: what a day's route depends on, read as the member asking, in the
 * itinerary's own order. One statement and no lock, so nothing is held once it returns.
 */
@Component
public class ItineraryStops {

    private final ActivityRepository activities;
    private final TripParticipation participation;

    ItineraryStops(ActivityRepository activities, TripParticipation participation) {
        this.activities = activities;
        this.participation = participation;
    }

    /** An activity of the day. Without a location, latitude and longitude are both null. */
    public record Stop(UUID id, int version, Double latitude, Double longitude, LocalTime startTime,
            LocalTime endTime) {

        @Override
        public String toString() {
            return "Stop[redacted]";
        }
    }

    /** The usual 404 for a caller who is not a member. */
    public void requireMember(UUID userId, UUID tripId) {
        participation.requireMember(userId, tripId);
    }

    /** The activities of that day that are not cancelled; the usual 404 for a caller who is not a member. */
    public List<Stop> onDay(UUID userId, UUID tripId, LocalDate date) {
        List<ActivityRow> rows = activities.findItinerary(tripId, userId);
        if (rows.isEmpty()) {
            throw TripParticipation.tripNotFound();
        }
        return rows.stream()
                .map(ActivityRow::activity)
                .filter(a -> a != null && date.equals(a.getDate()) && a.getStatus() != ActivityStatus.CANCELLED)
                .map(a -> {
                    Place place = a.getPlace();
                    return new Stop(a.getId(), a.getVersion(), place == null ? null : place.latitude(),
                            place == null ? null : place.longitude(), a.getStartTime(), a.getEndTime());
                })
                .toList();
    }
}
