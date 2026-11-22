package com.tripsync.trip;

import jakarta.persistence.LockModeType;
import java.time.LocalDate;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.Repository;
import org.springframework.data.repository.query.Param;
import org.springframework.transaction.annotation.Transactional;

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
     * SELECT ... FOR UPDATE of the owner's trip. Requires an active transaction (TripService.update's):
     * the row stays locked until it ends, so concurrent PATCH/DELETE of the same trip are serialised.
     * Empty when the trip is missing, not the owner's, or was deleted while waiting for the lock.
     */
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    Optional<Trip> findForUpdateByIdAndOwnerId(UUID id, UUID ownerId);

    /**
     * Writes all editable columns (the caller passes the merged state it computed under the row lock) and
     * moves updated_at with clock_timestamp(), so it differs from created_at/previous values even inside
     * one transaction. Only call it when something really changed. The owner predicate is repeated as
     * defence in depth. Flushes first and clears the persistence context after, so a later read re-reads
     * the row.
     *
     * @return 1, or 0 if the row is gone or not the owner's
     */
    @Modifying(flushAutomatically = true, clearAutomatically = true)
    @Transactional
    @Query(value = """
            UPDATE trips SET name = :name, destination_city = :city, destination_country = :country,
                start_date = :start, end_date = :end, description = CAST(:description AS varchar),
                updated_at = clock_timestamp()
            WHERE id = :id AND owner_id = :ownerId
            """, nativeQuery = true)
    int updateOwned(@Param("id") UUID id, @Param("ownerId") UUID ownerId, @Param("name") String name,
            @Param("city") String city, @Param("country") String country, @Param("start") LocalDate start,
            @Param("end") LocalDate end, @Param("description") String description);

    /** @return 1 if deleted, 0 if missing or not the owner's (indistinguishable on purpose) */
    @Modifying(flushAutomatically = true, clearAutomatically = true)
    @Transactional
    @Query(value = "DELETE FROM trips WHERE id = :id AND owner_id = :ownerId", nativeQuery = true)
    int deleteOwned(@Param("id") UUID id, @Param("ownerId") UUID ownerId);

    /**
     * The owner's trips ordered by start date, then id (a total order), capped at {@link #LIST_LIMIT}.
     * TEMPORARY CAP: there is no pagination yet; an owner with more trips silently sees only the first
     * 200 by this order. Add cursor/page parameters before that can happen in practice. The number in the
     * method name and LIST_LIMIT must be kept equal (a test checks it).
     */
    List<Trip> findTop200ByOwnerIdOrderByStartDateAscIdAsc(UUID ownerId);
}
