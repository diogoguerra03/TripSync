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
 * takes), 2. trip_members rows. PATCH and DELETE take the trip row FOR UPDATE (a DELETE then cascades to the
 * member rows). Member removal, leaving and ownership transfer lock the trip row too (see
 * {@link TripMemberService}). Whoever authorizes by role reads it again AFTER the lock.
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
     * The trip's date range, if the caller is a member of it. A projection, so it is always what the database
     * holds now, never a {@link Trip} already loaded in the persistence context (which, read before a lock,
     * could be stale after it).
     */
    @Query("""
            select new com.tripsync.trip.TripDates(t.startDate, t.endDate)
            from Trip t join TripMember m on m.tripId = t.id
            where t.id = :id and m.userId = :userId
            """)
    Optional<TripDates> findDatesAccessible(@Param("id") UUID id, @Param("userId") UUID userId);

    /** The destination of a trip of this user; empty for a non-member and for a missing trip alike. */
    @Query("""
            select new com.tripsync.trip.TripDestination(t.destinationCity, t.destinationCountry)
            from Trip t join TripMember m on m.tripId = t.id
            where t.id = :id and m.userId = :userId
            """)
    Optional<TripDestination> findDestinationAccessible(@Param("id") UUID id, @Param("userId") UUID userId);

    /** The destination country of a trip of this user; empty for a non-member and for a missing trip alike. */
    @Query("""
            select t.destinationCountry
            from Trip t join TripMember m on m.tripId = t.id
            where t.id = :id and m.userId = :userId
            """)
    Optional<String> findDestinationCountryAccessible(@Param("id") UUID id, @Param("userId") UUID userId);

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
     * Writes the whole cover and moves updated_at. Call it only under {@link #lockById} with the role already read
     * again (see {@link TripCovers}); the OWNER predicate is defence in depth.
     *
     * @return 1, or 0 if the row is gone or the caller is not its OWNER
     */
    @Modifying(flushAutomatically = true, clearAutomatically = true)
    @Transactional
    @Query(value = """
            UPDATE trips SET cover_provider = :provider, cover_photo_id = :photoId, cover_image_url = :imageUrl,
                cover_photographer_name = :photographerName, cover_photographer_url = :photographerUrl,
                cover_photo_url = :photoUrl, cover_alt_text = CAST(:altText AS varchar),
                updated_at = clock_timestamp()
            WHERE id = :id AND EXISTS (
                SELECT 1 FROM trip_members m WHERE m.trip_id = trips.id AND m.user_id = :userId AND m.role = 'OWNER')
            """, nativeQuery = true)
    int setCoverAsOwner(@Param("id") UUID id, @Param("userId") UUID userId, @Param("provider") String provider,
            @Param("photoId") String photoId, @Param("imageUrl") String imageUrl,
            @Param("photographerName") String photographerName, @Param("photographerUrl") String photographerUrl,
            @Param("photoUrl") String photoUrl, @Param("altText") String altText);

    /** As {@link #setCoverAsOwner}, leaving the trip without a cover. */
    @Modifying(flushAutomatically = true, clearAutomatically = true)
    @Transactional
    @Query(value = """
            UPDATE trips SET cover_provider = NULL, cover_photo_id = NULL, cover_image_url = NULL,
                cover_photographer_name = NULL, cover_photographer_url = NULL, cover_photo_url = NULL,
                cover_alt_text = NULL, updated_at = clock_timestamp()
            WHERE id = :id AND EXISTS (
                SELECT 1 FROM trip_members m WHERE m.trip_id = trips.id AND m.user_id = :userId AND m.role = 'OWNER')
            """, nativeQuery = true)
    int clearCoverAsOwner(@Param("id") UUID id, @Param("userId") UUID userId);

    /**
     * Deletes the trip (its member rows go with it, ON DELETE CASCADE) if the caller is its OWNER. Call it
     * only under {@link #lockById} with the role already read again: after waiting for a lock, this statement's
     * own EXISTS can still see the roles from before the wait.
     *
     * @return 1 if deleted, 0 if missing or the caller is not its OWNER
     */
    @Modifying(flushAutomatically = true, clearAutomatically = true)
    @Transactional
    @Query(value = """
            DELETE FROM trips WHERE id = :id AND EXISTS (
                SELECT 1 FROM trip_members m WHERE m.trip_id = trips.id AND m.user_id = :userId AND m.role = 'OWNER')
            """, nativeQuery = true)
    int deleteAsOwner(@Param("id") UUID id, @Param("userId") UUID userId);

    /**
     * The trips.owner_id half of an ownership transfer; the trip_members half is
     * {@link TripMemberRepository#demoteOwner} and {@link TripMemberRepository#promoteMember}. The database
     * checks at commit that both halves agree (trips_owner_member_fk, deferred). Moves updated_at.
     *
     * @return 1, or 0 if the row is gone or {@code currentOwnerId} is not its owner_id
     */
    @Modifying(flushAutomatically = true, clearAutomatically = true)
    @Transactional
    @Query(value = "UPDATE trips SET owner_id = :newOwnerId, updated_at = clock_timestamp() "
            + "WHERE id = :id AND owner_id = :currentOwnerId", nativeQuery = true)
    int changeOwner(@Param("id") UUID id, @Param("currentOwnerId") UUID currentOwnerId,
            @Param("newOwnerId") UUID newOwnerId);

    /** The caller's role with the trip's money settings (V12), as one membership-bound statement. */
    interface FinanceRow {
        String getRole();

        String getCurrency();

        Long getBudgetMinor();
    }

    @Query(value = "SELECT m.role AS \"role\", t.currency AS \"currency\", t.budget_minor AS \"budgetMinor\" "
            + "FROM trips t JOIN trip_members m ON m.trip_id = t.id WHERE t.id = :id AND m.user_id = :userId",
            nativeQuery = true)
    Optional<FinanceRow> findFinance(@Param("id") UUID id, @Param("userId") UUID userId);

    /**
     * Writes currency and budget together and moves updated_at. Call it only under {@link #lockById} with the role
     * already read again. The database refuses another currency once the trip has a financial record (V12).
     */
    @Modifying(flushAutomatically = true, clearAutomatically = true)
    @Transactional
    @Query(value = """
            UPDATE trips SET currency = :currency, budget_minor = CAST(:budget AS bigint),
                updated_at = clock_timestamp()
            WHERE id = :id AND EXISTS (
                SELECT 1 FROM trip_members m WHERE m.trip_id = trips.id AND m.user_id = :userId AND m.role = 'OWNER')
            """, nativeQuery = true)
    int setFinanceAsOwner(@Param("id") UUID id, @Param("userId") UUID userId, @Param("currency") String currency,
            @Param("budget") Long budget);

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
