package com.tripsync.trip;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Id;
import jakarta.persistence.IdClass;
import jakarta.persistence.Table;
import java.time.Instant;
import java.util.UUID;

/**
 * One user's membership of one trip. The owner has a row too (role OWNER), so this table is the single
 * source of truth for access. Read-only from the application's point of view: every write is an SQL
 * statement in {@link TripMemberRepository} (joined_at comes from the database clock). Both ids are plain
 * values, not associations.
 */
// Also read by name, with tripId and userId, in the itinerary's list query (ActivityRepository.findItinerary).
@Entity
@Table(name = "trip_members")
@IdClass(TripMemberId.class)
class TripMember {

    @Id
    @Column(name = "trip_id", nullable = false, updatable = false)
    private UUID tripId;

    @Id
    @Column(name = "user_id", nullable = false, updatable = false)
    private UUID userId;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 10, updatable = false)
    private TripRole role;

    @Column(name = "joined_at", nullable = false, updatable = false)
    private Instant joinedAt;

    protected TripMember() {
    }
}
