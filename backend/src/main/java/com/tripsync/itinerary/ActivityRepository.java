package com.tripsync.itinerary;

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
 * Deliberately not a JpaRepository: there is no findById that could load an activity of another trip. An activity
 * is always addressed by its trip AND its own id. Apart from {@link #findItinerary}, nothing here authorizes
 * anything: writes happen under {@code TripParticipation.lockAsMember}.
 */
interface ActivityRepository extends Repository<Activity, UUID> {

    /**
     * Inserts a new activity (one without an id) in the caller's transaction; id and timestamps are filled in.
     * Given an activity that already exists it writes nothing ({@link Activity} has no updatable column).
     */
    Activity save(Activity activity);

    /**
     * The trip's whole itinerary for one of its members, in ONE statement that starts from that user's membership,
     * so there is no moment between the check and the read: empty means "not a member, or no such trip"; a member
     * of a trip without activities gets a single row with a null activity. Membership and activities come from the
     * same snapshot. Authors are joined to users, not to members: they may have left.
     *
     * <p>Order: scheduled days first, by date; within a day the timed activities by start time, position, id, then
     * those without a time by position, id; the unscheduled ones last, by position, id. Dates outside the trip sort
     * by date like any other.
     */
    @Query("""
            select new com.tripsync.itinerary.ActivityRow(a, u.displayName)
            from com.tripsync.trip.TripMember me
            left join Activity a on a.tripId = me.tripId
            left join com.tripsync.user.User u on u.id = a.createdBy
            where me.tripId = :tripId and me.userId = :userId
            order by a.date asc nulls last, a.startTime asc nulls last, a.position, a.id
            """)
    List<ActivityRow> findItinerary(@Param("tripId") UUID tripId, @Param("userId") UUID userId);

    @Query("select a from Activity a where a.tripId = :tripId and a.id = :id")
    Optional<Activity> findByTripIdAndId(@Param("tripId") UUID tripId, @Param("id") UUID id);

    /** One activity of the trip with its author's name, as currently stored. */
    @Query("""
            select new com.tripsync.itinerary.ActivityRow(a, u.displayName)
            from Activity a join com.tripsync.user.User u on u.id = a.createdBy
            where a.tripId = :tripId and a.id = :id
            """)
    Optional<ActivityRow> findRow(@Param("tripId") UUID tripId, @Param("id") UUID id);

    @Query("select count(a) from Activity a where a.tripId = :tripId")
    long countByTrip(@Param("tripId") UUID tripId);

    /** The position after the last activity of that day (timed or not). Exact only under the trip lock. */
    @Query("select coalesce(max(a.position), -1) + 1 from Activity a where a.tripId = :tripId and a.date = :date")
    int nextPositionOn(@Param("tripId") UUID tripId, @Param("date") LocalDate date);

    /** The position after the last unscheduled activity. Exact only under the trip lock. */
    @Query("select coalesce(max(a.position), -1) + 1 from Activity a where a.tripId = :tripId and a.date is null")
    int nextUnscheduledPosition(@Param("tripId") UUID tripId);

    /**
     * The ids, in their current order, of what can be reordered by hand on that day: the activities without a time.
     * Ids only, so no entity is loaded that a later position update would leave stale. Exact only under the trip lock.
     */
    @Query("""
            select a.id from Activity a where a.tripId = :tripId and a.date = :date and a.startTime is null
            order by a.position, a.id
            """)
    List<UUID> findUntimedIdsOn(@Param("tripId") UUID tripId, @Param("date") LocalDate date);

    /** The same for the unscheduled backlog (which never has times). Exact only under the trip lock. */
    @Query("select a.id from Activity a where a.tripId = :tripId and a.date is null order by a.position, a.id")
    List<UUID> findUnscheduledIds(@Param("tripId") UUID tripId);

    /**
     * Manual reordering: writes the position and nothing else, so neither the version nor updated_at moves and an
     * edit based on the current version still applies.
     *
     * @return 1, or 0 if there is no such activity in this trip
     */
    @Modifying(flushAutomatically = true, clearAutomatically = true)
    @Query(value = "UPDATE activities SET position = :position WHERE id = :id AND trip_id = :tripId",
            nativeQuery = true)
    int setPosition(@Param("tripId") UUID tripId, @Param("id") UUID id, @Param("position") int position);

    /**
     * The only way an existing activity's content is changed: every editable column and the position, only if the
     * version is still {@code version}, which it then increments. updated_at moves with the database's clock. Flushes first and
     * clears the persistence context after, so a later read sees the new row and not an instance loaded before.
     *
     * @return 1, or 0 if there is no such activity in this trip at that version
     */
    @Modifying(flushAutomatically = true, clearAutomatically = true)
    @Query(value = """
            UPDATE activities SET title = :title, description = CAST(:description AS varchar), category = :category,
                activity_date = CAST(:date AS date), start_time = CAST(:startTime AS time),
                end_time = CAST(:endTime AS time), location_name = CAST(:locationName AS varchar),
                address = CAST(:address AS varchar), latitude = CAST(:latitude AS double precision),
                longitude = CAST(:longitude AS double precision),
                location_source = CAST(:locationSource AS varchar), place_id = CAST(:placeId AS varchar),
                place_attribution = CAST(:placeAttribution AS varchar), status = :status, position = :position,
                version = version + 1, updated_at = clock_timestamp()
            WHERE id = :id AND trip_id = :tripId AND version = :version
            """, nativeQuery = true)
    int updateIfUnchanged(@Param("tripId") UUID tripId, @Param("id") UUID id, @Param("version") int version,
            @Param("title") String title, @Param("description") String description,
            @Param("category") String category, @Param("date") LocalDate date,
            @Param("startTime") LocalTime startTime, @Param("endTime") LocalTime endTime,
            @Param("locationName") String locationName, @Param("address") String address,
            @Param("latitude") Double latitude, @Param("longitude") Double longitude,
            @Param("locationSource") String locationSource, @Param("placeId") String placeId,
            @Param("placeAttribution") String placeAttribution, @Param("status") String status,
            @Param("position") int position);

    /** @return 1, or 0 if there is no such activity in this trip */
    @Modifying(flushAutomatically = true, clearAutomatically = true)
    @Query(value = "DELETE FROM activities WHERE id = :id AND trip_id = :tripId", nativeQuery = true)
    int deleteFromTrip(@Param("tripId") UUID tripId, @Param("id") UUID id);
}
