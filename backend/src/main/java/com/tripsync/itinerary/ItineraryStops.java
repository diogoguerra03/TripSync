package com.tripsync.itinerary;

import com.tripsync.trip.TripParticipation;
import java.time.LocalDate;
import java.time.LocalTime;
import java.util.List;
import java.util.UUID;
import org.springframework.stereotype.Component;

/**
 * The public face of the itinerary for routing and planning: what a day's route or order or a trip's insights depend on,
 * read as the member asking, in the itinerary's own order. One statement and no lock, so nothing is held once it returns.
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

    /**
     * An activity of the trip as the planning insights see it: no title, text or author. Without a location,
     * latitude and longitude are both null. A status that is neither planned nor cancelled is completed.
     */
    public record Scheduled(UUID id, LocalDate date, LocalTime startTime, LocalTime endTime, boolean planned,
            boolean cancelled, boolean transport, Double latitude, Double longitude) {

        @Override
        public String toString() {
            return "Scheduled[redacted]";
        }
    }

    /**
     * The whole itinerary, cancelled activities included; the usual 404 for a caller who is not a member. One
     * statement.
     */
    public List<Scheduled> schedule(UUID userId, UUID tripId) {
        List<ActivityRow> rows = activities.findItinerary(tripId, userId);
        if (rows.isEmpty()) {
            throw TripParticipation.tripNotFound();
        }
        return rows.stream()
                .map(ActivityRow::activity)
                .filter(a -> a != null)
                .map(a -> {
                    Place place = a.getPlace();
                    return new Scheduled(a.getId(), a.getDate(), a.getStartTime(), a.getEndTime(),
                            a.getStatus() == ActivityStatus.PLANNED, a.getStatus() == ActivityStatus.CANCELLED,
                            a.getCategory() == ActivityCategory.TRANSPORT, place == null ? null : place.latitude(),
                            place == null ? null : place.longitude());
                })
                .toList();
    }

    /** An activity of one day as ordering it sees it: no title, text or author. As {@link Scheduled}, and versioned. */
    public record DayEntry(UUID id, int version, LocalTime startTime, boolean planned, boolean cancelled,
            boolean transport, Double latitude, Double longitude) {

        @Override
        public String toString() {
            return "DayEntry[redacted]";
        }
    }

    /**
     * Every activity of that date, cancelled ones included, in itinerary order; the usual 404 for a caller who is not
     * a member. One statement, so one consistent state.
     */
    public List<DayEntry> day(UUID userId, UUID tripId, LocalDate date) {
        List<ActivityRow> rows = activities.findItinerary(tripId, userId);
        if (rows.isEmpty()) {
            throw TripParticipation.tripNotFound();
        }
        return rows.stream()
                .map(ActivityRow::activity)
                .filter(a -> a != null && date.equals(a.getDate()))
                .map(a -> {
                    Place place = a.getPlace();
                    return new DayEntry(a.getId(), a.getVersion(), a.getStartTime(),
                            a.getStatus() == ActivityStatus.PLANNED, a.getStatus() == ActivityStatus.CANCELLED,
                            a.getCategory() == ActivityCategory.TRANSPORT, place == null ? null : place.latitude(),
                            place == null ? null : place.longitude());
                })
                .toList();
    }

    /**
     * An activity of the trip as duplicate detection sees it: what it is called and where it is, nothing else. The
     * place id and the position are null without a location.
     */
    public record Known(String title, String locationName, String placeId, Double latitude, Double longitude) {

        @Override
        public String toString() {
            return "Known[redacted]";
        }
    }

    /**
     * What the trip already has, on every day and on none, WITHOUT the cancelled activities (a cancelled activity
     * does not stop its place from being suggested again); the usual 404 for a caller who is not a member. One
     * statement.
     */
    public List<Known> known(UUID userId, UUID tripId) {
        List<ActivityRow> rows = activities.findItinerary(tripId, userId);
        if (rows.isEmpty()) {
            throw TripParticipation.tripNotFound();
        }
        return rows.stream()
                .map(ActivityRow::activity)
                .filter(a -> a != null && a.getStatus() != ActivityStatus.CANCELLED)
                .map(a -> {
                    Place place = a.getPlace();
                    return new Known(a.getTitle(), a.getLocationName(), place == null ? null : place.placeId(),
                            place == null ? null : place.latitude(), place == null ? null : place.longitude());
                })
                .toList();
    }

    /** An activity and the number its edits advance. A reorder changes neither. */
    public record Revision(UUID id, int version) {
    }

    /**
     * Every activity of the trip, cancelled ones included, as a way to notice that something was added, removed or
     * edited; the usual 404 for a caller who is not a member. One statement.
     */
    public List<Revision> revisions(UUID userId, UUID tripId) {
        List<ActivityRow> rows = activities.findItinerary(tripId, userId);
        if (rows.isEmpty()) {
            throw TripParticipation.tripNotFound();
        }
        return rows.stream()
                .map(ActivityRow::activity)
                .filter(a -> a != null)
                .map(a -> new Revision(a.getId(), a.getVersion()))
                .toList();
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
