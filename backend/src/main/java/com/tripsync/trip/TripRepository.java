package com.tripsync.trip;

import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.repository.Repository;

/**
 * Deliberately not a JpaRepository: there is no findById(id) that could load somebody else's trip. Every
 * read is scoped by owner; a trip that is missing and a trip owned by someone else are indistinguishable
 * (both empty). Today only the owner can see a trip; when members arrive, these queries are the place
 * where membership is checked.
 */
public interface TripRepository extends Repository<Trip, UUID> {

    /** Maximum number of trips {@link #findTop200ByOwnerIdOrderByStartDateAscIdAsc} returns. */
    int LIST_LIMIT = 200;

    /** Inserts in its own short transaction; created_at/updated_at are populated by the database. */
    Trip save(Trip trip);

    Optional<Trip> findByIdAndOwnerId(UUID id, UUID ownerId);

    /**
     * The owner's trips ordered by start date, then id (a total order), capped at {@link #LIST_LIMIT}.
     * TEMPORARY CAP: there is no pagination yet; an owner with more trips silently sees only the first
     * 200 by this order. Add cursor/page parameters before that can happen in practice. The number in the
     * method name and LIST_LIMIT must be kept equal (a test checks it).
     */
    List<Trip> findTop200ByOwnerIdOrderByStartDateAscIdAsc(UUID ownerId);
}
