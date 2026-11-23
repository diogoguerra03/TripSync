package com.tripsync.trip;

import java.time.LocalDate;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.domain.Limit;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.Repository;
import org.springframework.data.repository.query.Param;
import org.springframework.transaction.annotation.Transactional;

/**
 * Deliberately not a JpaRepository: there is no findById(id) that could load somebody else's trip. Every
 * read joins the CALLER's row in trip_members (owned or joined trips alike); a trip that is missing and a
 * trip the caller is not a member of are indistinguishable (both empty). Writes of the editable columns
 * and the delete additionally require the caller's OWNER membership in the same statement.
 *
 * <p>Lock ordering (every code path that locks more than one thing follows it, which is what keeps the
 * feature deadlock-free): 1. the trip row ({@link #lockById}, or the row lock a DELETE/UPDATE of trips
 * takes), 2. trip_members rows. PATCH takes the trip row FOR UPDATE; a trip DELETE takes it implicitly and
 * then cascades to the member rows. Member removal and leaving touch a single trip_members row in one
 * statement and never lock the trip row (they do not need to: see {@link TripMemberRepository}).
 */
public interface TripRepository extends Repository<Trip, UUID> {

    /** Maximum number of trips {@link #findAllAccessible} returns (temporary cap, no pagination yet). */
    int LIST_LIMIT = 200;

    /** Inserts in the caller's transaction; created_at/updated_at are populated by the database. */
    Trip save(Trip trip);

    /** The trip with the caller's role and the member count, if the caller is a member of it. */
    @Query("""
            select new com.tripsync.trip.TripView(t, m.role,
                (select count(c) from TripMember c where c.tripId = t.id))
            from Trip t join TripMember m on m.tripId = t.id
            where t.id = :id and m.userId = :userId
            """)
    Optional<TripView> findAccessible(@Param("id") UUID id, @Param("userId") UUID userId);

    /**
     * SELECT ... FOR UPDATE of the trip row, so concurrent PATCH/DELETE of the same trip are serialised.
     * Requires an active transaction (TripService.update's); the row stays locked until it ends. Returns
     * only the id: it is a lock primitive, to be called AFTER the caller's membership was established
     * (non-members never take locks), and the caller's role must be re-read after it returns (a fresh
     * statement, so it sees everything committed while waiting). Empty when the trip is missing or was
     * deleted while waiting for the lock.
     */
    @Query(value = "SELECT id FROM trips WHERE id = :id FOR UPDATE", nativeQuery = true)
    Optional<UUID> lockById(@Param("id") UUID id);

    /**
     * Writes all editable columns (the caller passes the merged state it computed under the row lock) and
     * moves updated_at with clock_timestamp(), so it differs from created_at/previous values even inside
     * one transaction. Only call it when something really changed. The OWNER-membership predicate is
     * repeated as defence in depth. Flushes first and clears the persistence context after, so a later read
     * re-reads the row.
     *
     * @return 1, or 0 if the row is gone or the caller is not its OWNER
     */
    @Modifying(flushAutomatically = true, clearAutomatically = true)
    @Transactional
    @Query(value = """
            UPDATE trips SET name = :name, destination_city = :city, destination_country = :country,
                start_date = :start, end_date = :end, description = CAST(:description AS varchar),
                updated_at = clock_timestamp()
            WHERE id = :id AND EXISTS (
                SELECT 1 FROM trip_members m WHERE m.trip_id = trips.id AND m.user_id = :userId AND m.role = 'OWNER')
            """, nativeQuery = true)
    int updateAsOwner(@Param("id") UUID id, @Param("userId") UUID userId, @Param("name") String name,
            @Param("city") String city, @Param("country") String country, @Param("start") LocalDate start,
            @Param("end") LocalDate end, @Param("description") String description);

    /**
     * Deletes the trip (its member rows go with it, ON DELETE CASCADE) if the caller is its OWNER.
     *
     * @return 1 if deleted, 0 if missing or the caller is not its OWNER (the caller decides 403 vs 404
     *         afterwards with a membership lookup)
     */
    @Modifying(flushAutomatically = true, clearAutomatically = true)
    @Transactional
    @Query(value = """
            DELETE FROM trips WHERE id = :id AND EXISTS (
                SELECT 1 FROM trip_members m WHERE m.trip_id = trips.id AND m.user_id = :userId AND m.role = 'OWNER')
            """, nativeQuery = true)
    int deleteAsOwner(@Param("id") UUID id, @Param("userId") UUID userId);

    /**
     * The trips the caller is a member of (owned or joined), ordered by start date, then id (a total
     * order), capped by {@code limit}. TEMPORARY CAP: there is no pagination yet; a user with more trips
     * silently sees only the first {@link #LIST_LIMIT} by this order. Add cursor/page parameters before
     * that can happen in practice.
     */
    @Query("""
            select new com.tripsync.trip.TripView(t, m.role,
                (select count(c) from TripMember c where c.tripId = t.id))
            from Trip t join TripMember m on m.tripId = t.id
            where m.userId = :userId
            order by t.startDate, t.id
            """)
    List<TripView> findAllAccessible(@Param("userId") UUID userId, Limit limit);
}
