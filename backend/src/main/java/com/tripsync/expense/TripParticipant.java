package com.tripsync.expense;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.Instant;
import java.util.UUID;

/**
 * A financial identity of one trip (table trip_participants, V12): an account or, in the future, a named guest.
 * It grants nothing: access comes from trip membership alone, and it stays when the membership ends. Read-only
 * here; rows are written by {@link TripParticipantRepository#insertForMember}. Nothing creates guests.
 */
@Entity
@Table(name = "trip_participants")
class TripParticipant {

    @Id
    @Column(nullable = false, updatable = false)
    private UUID id;

    @Column(name = "trip_id", nullable = false, updatable = false)
    private UUID tripId;

    @Column(name = "user_id", updatable = false)
    private UUID userId;

    @Column(name = "guest_name", length = 100, updatable = false)
    private String guestName;

    @Column(name = "created_at", nullable = false, insertable = false, updatable = false)
    private Instant createdAt;

    protected TripParticipant() {
    }

    UUID getId() {
        return id;
    }

    UUID getTripId() {
        return tripId;
    }

    /** Null for a guest. */
    UUID getUserId() {
        return userId;
    }

    /** Null for an account. */
    String getGuestName() {
        return guestName;
    }

    Instant getCreatedAt() {
        return createdAt;
    }
}
