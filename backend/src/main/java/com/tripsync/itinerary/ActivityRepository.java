package com.tripsync.itinerary;

import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.Repository;
import org.springframework.data.repository.query.Param;

/**
 * Deliberately not a JpaRepository: there is no findById that could load an activity of another trip. An activity
 * is always addressed by its trip AND its own id. This does not authorize anything: the caller's membership of the
 * trip is to be established first ({@code TripParticipation}). Queries are added with the features that need them.
 */
interface ActivityRepository extends Repository<Activity, UUID> {

    /**
     * Inserts a new activity (one without an id) in the caller's transaction; id and timestamps are filled in.
     * Given an activity that already exists it writes nothing ({@link Activity} has no updatable column).
     */
    Activity save(Activity activity);

    @Query("select a from Activity a where a.tripId = :tripId and a.id = :id")
    Optional<Activity> findByTripIdAndId(@Param("tripId") UUID tripId, @Param("id") UUID id);
}
