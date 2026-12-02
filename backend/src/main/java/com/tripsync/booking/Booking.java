package com.tripsync.booking;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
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
 * One booking of a trip (table bookings, V16). As the checklist entity: no setters and every column
 * {@code updatable = false}, so JPA inserts and reads; a change is the targeted UPDATE of the repository, which also
 * owns {@code version}. Dates and times are LOCAL wall-clock values with the IANA zone name that gives them meaning
 * (never an offset, never an instant). Everything but id, trip and category is potentially sensitive and reaches no
 * log ({@link #toString} is redacted).
 */
@Entity
@Table(name = "bookings")
class Booking {

    @Id
    @GeneratedValue
    @Column(nullable = false, updatable = false)
    private UUID id;

    @Column(name = "trip_id", nullable = false, updatable = false)
    private UUID tripId;

    @Column(nullable = false, length = 20, updatable = false)
    private String category;

    @Column(nullable = false, length = 10, updatable = false)
    private String status;

    @Column(nullable = false, length = 100, updatable = false)
    private String title;

    @Column(length = 100, updatable = false)
    private String provider;

    @Column(name = "confirmation_ref", length = 64, updatable = false)
    private String confirmationRef;

    @Column(name = "start_date", updatable = false)
    private LocalDate startDate;

    @Column(name = "start_time", updatable = false)
    private LocalTime startTime;

    @Column(name = "start_tz", length = 64, updatable = false)
    private String startZone;

    @Column(name = "end_date", updatable = false)
    private LocalDate endDate;

    @Column(name = "end_time", updatable = false)
    private LocalTime endTime;

    @Column(name = "end_tz", length = 64, updatable = false)
    private String endZone;

    @Column(length = 100, updatable = false)
    private String origin;

    @Column(length = 100, updatable = false)
    private String destination;

    @Column(name = "location_name", length = 100, updatable = false)
    private String locationName;

    @Column(length = 300, updatable = false)
    private String address;

    @Column(length = 500, updatable = false)
    private String url;

    @Column(length = 2000, updatable = false)
    private String notes;

    @Column(name = "activity_id", updatable = false)
    private UUID activityId;

    @Column(name = "expense_id", updatable = false)
    private UUID expenseId;

    @Column(nullable = false, updatable = false)
    private int version;

    @Column(name = "created_by", nullable = false, updatable = false)
    private UUID createdBy;

    @Generated(event = EventType.INSERT)
    @Column(name = "created_at", nullable = false, insertable = false, updatable = false)
    private Instant createdAt;

    @Generated(event = EventType.INSERT)
    @Column(name = "updated_at", nullable = false, insertable = false, updatable = false)
    private Instant updatedAt;

    protected Booking() {
    }

    Booking(UUID tripId, UUID createdBy, BookingDraft d) {
        this.tripId = tripId;
        this.createdBy = createdBy;
        this.category = d.category.name();
        this.status = d.status.name();
        this.title = d.title;
        this.provider = d.provider;
        this.confirmationRef = d.confirmationRef;
        this.startDate = d.startDate;
        this.startTime = d.startTime;
        this.startZone = d.startZone;
        this.endDate = d.endDate;
        this.endTime = d.endTime;
        this.endZone = d.endZone;
        this.origin = d.origin;
        this.destination = d.destination;
        this.locationName = d.locationName;
        this.address = d.address;
        this.url = d.url;
        this.notes = d.notes;
        this.activityId = d.activityId;
        this.expenseId = d.expenseId;
    }

    UUID getId() {
        return id;
    }

    BookingCategory getCategory() {
        return BookingCategory.parse(category);
    }

    BookingStatus getStatus() {
        return BookingStatus.parse(status);
    }

    String getTitle() {
        return title;
    }

    String getProvider() {
        return provider;
    }

    String getConfirmationRef() {
        return confirmationRef;
    }

    LocalDate getStartDate() {
        return startDate;
    }

    LocalTime getStartTime() {
        return startTime;
    }

    String getStartZone() {
        return startZone;
    }

    LocalDate getEndDate() {
        return endDate;
    }

    LocalTime getEndTime() {
        return endTime;
    }

    String getEndZone() {
        return endZone;
    }

    String getOrigin() {
        return origin;
    }

    String getDestination() {
        return destination;
    }

    String getLocationName() {
        return locationName;
    }

    String getAddress() {
        return address;
    }

    String getUrl() {
        return url;
    }

    String getNotes() {
        return notes;
    }

    UUID getActivityId() {
        return activityId;
    }

    UUID getExpenseId() {
        return expenseId;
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

    @Override
    public String toString() {
        return "Booking[redacted]";
    }
}
