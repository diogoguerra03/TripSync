package com.tripsync.itinerary;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.util.UUID;
import org.hibernate.annotations.Generated;
import org.hibernate.generator.EventType;

/**
 * One activity of a trip's itinerary (table activities: V9, location columns V10).
 *
 * <p><b>Date and times are the local wall clock of the destination</b>: {@link LocalDate} and {@link LocalTime},
 * never instants, never converted. No date means unscheduled (and then no times). An end earlier than the start
 * is the following day.
 *
 * <p>The trip and the author are plain ids, not associations: nothing cascades from here to trips or users, and
 * nothing here reads memberships. {@code createdBy} says who added it and grants nothing; it stays when that
 * account leaves, is removed or hands the trip over.
 *
 * <p>There are no setters and every column is {@code updatable = false}: JPA inserts a row and reads it, and never
 * updates one. That matters for {@code save}, which would otherwise MERGE a detached instance that already has an id
 * and silently put an old copy, version included, over a newer edit. Changes are to be written by explicit
 * statements, as for trips.
 *
 * <p><b>version is managed explicitly, not with {@code @Version}.</b> It is the number a client saw and sends back
 * with an edit; an edit is to compare it and add one in the same statement. Reordering changes {@code position}
 * only and must leave it alone, which JPA's optimistic locking would not do for a managed entity (any dirty field
 * bumps it, and a version set by hand is ignored). Writes of one trip are serialised by the trip row lock, so
 * nothing else is needed against concurrent writers.
 *
 * <p>This class validates nothing: the database refuses what V9 and V10 forbid, and the input is validated first.
 */
@Entity
@Table(name = "activities")
class Activity {

    @Id
    @GeneratedValue
    @Column(nullable = false, updatable = false)
    private UUID id;

    @Column(name = "trip_id", nullable = false, updatable = false)
    private UUID tripId;

    @Column(nullable = false, length = 100, updatable = false)
    private String title;

    @Column(length = 2000, updatable = false)
    private String description;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 20, updatable = false)
    private ActivityCategory category;

    @Column(name = "activity_date", updatable = false)
    private LocalDate date;

    @Column(name = "start_time", updatable = false)
    private LocalTime startTime;

    @Column(name = "end_time", updatable = false)
    private LocalTime endTime;

    @Column(name = "location_name", length = 100, updatable = false)
    private String locationName;

    @Column(length = 300, updatable = false)
    private String address;

    // The location (see Place): latitude, longitude and locationSource are all null or all present, and the other
    // two exist only with them.
    @Column(updatable = false)
    private Double latitude;

    @Column(updatable = false)
    private Double longitude;

    @Enumerated(EnumType.STRING)
    @Column(name = "location_source", length = 20, updatable = false)
    private PlaceSource locationSource;

    @Column(name = "place_id", length = 512, updatable = false)
    private String placeId;

    @Column(name = "place_attribution", length = 300, updatable = false)
    private String placeAttribution;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 10, updatable = false)
    private ActivityStatus status;

    /** Order among the activities without a time of one day, or of the unscheduled ones. Not unique. */
    @Column(nullable = false, updatable = false)
    private int position;

    @Column(nullable = false, updatable = false)
    private int version;

    @Column(name = "created_by", nullable = false, updatable = false)
    private UUID createdBy;

    @Generated(event = EventType.INSERT)
    @Column(name = "created_at", nullable = false, insertable = false, updatable = false)
    private Instant createdAt;

    /** Set by the database on insert; the statement that changes an activity is to set it, as for trips. */
    @Generated(event = EventType.INSERT)
    @Column(name = "updated_at", nullable = false, insertable = false, updatable = false)
    private Instant updatedAt;

    protected Activity() {
    }

    /** A new activity: version 0. A null category is OTHER and a null status PLANNED, as in the table. */
    Activity(UUID tripId, UUID createdBy, String title, String description, ActivityCategory category,
            LocalDate date, LocalTime startTime, LocalTime endTime, String locationName, String address, Place place,
            ActivityStatus status, int position) {
        this.tripId = tripId;
        this.createdBy = createdBy;
        this.title = title;
        this.description = description;
        this.category = category == null ? ActivityCategory.OTHER : category;
        this.date = date;
        this.startTime = startTime;
        this.endTime = endTime;
        this.locationName = locationName;
        this.address = address;
        if (place != null) {
            this.latitude = place.latitude();
            this.longitude = place.longitude();
            this.locationSource = place.source();
            this.placeId = place.placeId();
            this.placeAttribution = place.attribution();
        }
        this.status = status == null ? ActivityStatus.PLANNED : status;
        this.position = position;
    }

    UUID getId() {
        return id;
    }

    UUID getTripId() {
        return tripId;
    }

    String getTitle() {
        return title;
    }

    String getDescription() {
        return description;
    }

    ActivityCategory getCategory() {
        return category;
    }

    LocalDate getDate() {
        return date;
    }

    LocalTime getStartTime() {
        return startTime;
    }

    LocalTime getEndTime() {
        return endTime;
    }

    String getLocationName() {
        return locationName;
    }

    String getAddress() {
        return address;
    }

    /** The location, or null. */
    Place getPlace() {
        return locationSource == null ? null
                : new Place(latitude, longitude, locationSource, placeId, placeAttribution);
    }

    ActivityStatus getStatus() {
        return status;
    }

    int getPosition() {
        return position;
    }

    int getVersion() {
        return version;
    }

    UUID getCreatedBy() {
        return createdBy;
    }

    Instant getCreatedAt() {
        return createdAt;
    }

    Instant getUpdatedAt() {
        return updatedAt;
    }
}
