package com.tripsync.booking;

import java.time.LocalDate;
import java.time.LocalTime;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.Repository;
import org.springframework.data.repository.query.Param;

/**
 * Bookings, always addressed by trip AND id (no findById that could load another trip's booking). Nothing here
 * authorizes; writes happen under the trip lock. The link summaries read the activities and expenses tables by native
 * query and only ever select ids, titles and whether an expense is deleted: never an amount, so bookings and money
 * stay apart, and no existing expense or statistics query reads {@code bookings}.
 */
interface BookingRepository extends Repository<Booking, UUID> {

    /** What the response shows of a linked activity. */
    interface ActivityLink {
        UUID getId();

        String getTitle();
    }

    /** What the response shows of a linked expense: its description, and whether it was soft-deleted. */
    interface ExpenseLink {
        UUID getId();

        String getTitle();

        boolean getDeleted();
    }

    Booking save(Booking booking);

    @Query("select b from Booking b where b.tripId = :tripId and b.id = :id")
    Optional<Booking> find(@Param("tripId") UUID tripId, @Param("id") UUID id);

    /** {@code category} and {@code status} are an exact value, or the empty string for "any". */
    @Query("""
            select b from Booking b where b.tripId = :tripId
              and (:category = '' or b.category = :category) and (:status = '' or b.status = :status)
            order by b.startDate asc nulls last, b.startTime asc nulls last, b.createdAt, b.id
            """)
    List<Booking> findByTrip(@Param("tripId") UUID tripId, @Param("category") String category,
            @Param("status") String status);

    /** Only what {@link BookingSchedule} shows: no reference, link, note, name or place is read. */
    @Query("""
            select new com.tripsync.booking.BookingDates(b.id, b.category, b.status, b.startDate, b.endDate,
                b.activityId)
            from Booking b where b.tripId = :tripId
            order by b.startDate asc nulls last, b.createdAt, b.id
            """)
    List<BookingDates> findDates(@Param("tripId") UUID tripId);

    @Query("select count(b) from Booking b where b.tripId = :tripId")
    long countByTrip(@Param("tripId") UUID tripId);

    /** The activities the trip's bookings link to, in one statement whatever their number. */
    @Query(value = "SELECT a.id AS id, a.title AS title FROM activities a WHERE a.trip_id = :tripId AND a.id IN "
            + "(SELECT b.activity_id FROM bookings b WHERE b.trip_id = :tripId)", nativeQuery = true)
    List<ActivityLink> linkedActivities(@Param("tripId") UUID tripId);

    @Query(value = "SELECT e.id AS id, e.description AS title, (e.deleted_at IS NOT NULL) AS deleted "
            + "FROM expenses e WHERE e.trip_id = :tripId AND e.id IN "
            + "(SELECT b.expense_id FROM bookings b WHERE b.trip_id = :tripId)", nativeQuery = true)
    List<ExpenseLink> linkedExpenses(@Param("tripId") UUID tripId);

    @Query(value = "SELECT a.id AS id, a.title AS title FROM activities a WHERE a.trip_id = :tripId AND a.id = :id",
            nativeQuery = true)
    Optional<ActivityLink> activity(@Param("tripId") UUID tripId, @Param("id") UUID id);

    @Query(value = "SELECT e.id AS id, e.description AS title, (e.deleted_at IS NOT NULL) AS deleted "
            + "FROM expenses e WHERE e.trip_id = :tripId AND e.id = :id", nativeQuery = true)
    Optional<ExpenseLink> expense(@Param("tripId") UUID tripId, @Param("id") UUID id);

    /**
     * Every editable column, only if the version is still {@code version}, which it then increments; updated_at moves
     * with the database's clock.
     *
     * @return 1, or 0 if there is no such booking in this trip at that version
     */
    @Modifying(flushAutomatically = true, clearAutomatically = true)
    @Query(value = """
            UPDATE bookings SET category = :category, status = :status, title = :title,
                provider = CAST(:provider AS varchar), confirmation_ref = CAST(:confirmationRef AS varchar),
                start_date = CAST(:startDate AS date), start_time = CAST(:startTime AS time),
                start_tz = CAST(:startZone AS varchar), end_date = CAST(:endDate AS date),
                end_time = CAST(:endTime AS time), end_tz = CAST(:endZone AS varchar),
                origin = CAST(:origin AS varchar), destination = CAST(:destination AS varchar),
                location_name = CAST(:locationName AS varchar), address = CAST(:address AS varchar),
                url = CAST(:url AS varchar), notes = CAST(:notes AS varchar),
                activity_id = CAST(:activityId AS uuid), expense_id = CAST(:expenseId AS uuid),
                version = version + 1, updated_at = clock_timestamp()
            WHERE id = :id AND trip_id = :tripId AND version = :version
            """, nativeQuery = true)
    int updateIfUnchanged(@Param("tripId") UUID tripId, @Param("id") UUID id, @Param("version") int version,
            @Param("category") String category, @Param("status") String status, @Param("title") String title,
            @Param("provider") String provider, @Param("confirmationRef") String confirmationRef,
            @Param("startDate") LocalDate startDate, @Param("startTime") LocalTime startTime,
            @Param("startZone") String startZone, @Param("endDate") LocalDate endDate,
            @Param("endTime") LocalTime endTime, @Param("endZone") String endZone, @Param("origin") String origin,
            @Param("destination") String destination, @Param("locationName") String locationName,
            @Param("address") String address, @Param("url") String url, @Param("notes") String notes,
            @Param("activityId") UUID activityId, @Param("expenseId") UUID expenseId);

    /** @return 1, or 0 if there is no such booking in this trip */
    @Modifying(flushAutomatically = true, clearAutomatically = true)
    @Query(value = "DELETE FROM bookings WHERE id = :id AND trip_id = :tripId", nativeQuery = true)
    int delete(@Param("tripId") UUID tripId, @Param("id") UUID id);
}
