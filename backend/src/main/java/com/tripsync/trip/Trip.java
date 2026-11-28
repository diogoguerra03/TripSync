package com.tripsync.trip;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.Instant;
import java.time.LocalDate;
import java.util.UUID;
import org.hibernate.annotations.Generated;
import org.hibernate.generator.EventType;

/**
 * A trip and its single owner. The owner is a plain id, not an association: nothing here navigates to
 * the user. Dates are calendar dates without a time zone. created_at/updated_at come from the database
 * clock (column default now()) and are read back after the insert.
 */
@Entity
@Table(name = "trips")
public class Trip {

    @Id
    @GeneratedValue
    private UUID id;

    @Column(name = "owner_id", nullable = false, updatable = false)
    private UUID ownerId;

    @Column(nullable = false, length = 100)
    private String name;

    @Column(name = "destination_city", nullable = false, length = 100)
    private String destinationCity;

    @Column(name = "destination_country", nullable = false, length = 2)
    private String destinationCountry;

    @Column(name = "start_date", nullable = false)
    private LocalDate startDate;

    @Column(name = "end_date", nullable = false)
    private LocalDate endDate;

    @Column(length = 2000)
    private String description;

    // The cover photograph, all absent or all but the alternative text present (see V11). Only read here: it is
    // written by explicit statements (TripRepository), so no other write of a trip can touch it.

    @Column(name = "cover_provider", length = 20, insertable = false, updatable = false)
    private String coverProvider;

    @Column(name = "cover_photo_id", length = 64, insertable = false, updatable = false)
    private String coverPhotoId;

    @Column(name = "cover_image_url", length = 1000, insertable = false, updatable = false)
    private String coverImageUrl;

    @Column(name = "cover_photographer_name", length = 200, insertable = false, updatable = false)
    private String coverPhotographerName;

    @Column(name = "cover_photographer_url", length = 500, insertable = false, updatable = false)
    private String coverPhotographerUrl;

    @Column(name = "cover_photo_url", length = 500, insertable = false, updatable = false)
    private String coverPhotoUrl;

    @Column(name = "cover_alt_text", length = 300, insertable = false, updatable = false)
    private String coverAltText;

    @Generated(event = EventType.INSERT)
    @Column(name = "created_at", nullable = false, insertable = false, updatable = false)
    private Instant createdAt;

    @Generated(event = EventType.INSERT)
    @Column(name = "updated_at", nullable = false, insertable = false, updatable = false)
    private Instant updatedAt;

    protected Trip() {
    }

    Trip(UUID ownerId, String name, String destinationCity, String destinationCountry,
            LocalDate startDate, LocalDate endDate, String description) {
        this.ownerId = ownerId;
        this.name = name;
        this.destinationCity = destinationCity;
        this.destinationCountry = destinationCountry;
        this.startDate = startDate;
        this.endDate = endDate;
        this.description = description;
    }

    public UUID getId() {
        return id;
    }

    public UUID getOwnerId() {
        return ownerId;
    }

    public String getName() {
        return name;
    }

    public String getDestinationCity() {
        return destinationCity;
    }

    public String getDestinationCountry() {
        return destinationCountry;
    }

    public LocalDate getStartDate() {
        return startDate;
    }

    public LocalDate getEndDate() {
        return endDate;
    }

    public String getDescription() {
        return description;
    }

    /** Null when the trip has no cover photograph. */
    public TripCover getCover() {
        return coverProvider == null ? null : new TripCover(coverProvider, coverPhotoId, coverImageUrl,
                coverPhotographerName, coverPhotographerUrl, coverPhotoUrl, coverAltText);
    }

    public Instant getCreatedAt() {
        return createdAt;
    }

    public Instant getUpdatedAt() {
        return updatedAt;
    }
}
