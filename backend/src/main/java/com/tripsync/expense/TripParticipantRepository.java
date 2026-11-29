package com.tripsync.expense;

import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.Repository;
import org.springframework.data.repository.query.Param;

/** Nothing here authorizes anything, and there is no update or delete: identities are permanent. */
interface TripParticipantRepository extends Repository<TripParticipant, UUID> {

    /**
     * Gives a CURRENT member of the trip a participant identity unless there is one: one statement that starts
     * from the membership, so nobody else can get an identity through it. Call it under the trip lock.
     *
     * @return 1 when a row was inserted, 0 when it existed or the user is not a member
     */
    @Modifying(flushAutomatically = true, clearAutomatically = true)
    @Query(value = "INSERT INTO trip_participants (trip_id, user_id) "
            + "SELECT trip_id, user_id FROM trip_members WHERE trip_id = :tripId AND user_id = :userId "
            + "ON CONFLICT (trip_id, user_id) DO NOTHING", nativeQuery = true)
    int insertForMember(@Param("tripId") UUID tripId, @Param("userId") UUID userId);

    /**
     * The same for every current member without an identity, in one statement. Only under the trip lock, with the
     * participant limit checked.
     */
    @Modifying(flushAutomatically = true, clearAutomatically = true)
    @Query(value = "INSERT INTO trip_participants (trip_id, user_id) "
            + "SELECT trip_id, user_id FROM trip_members WHERE trip_id = :tripId "
            + "ON CONFLICT (trip_id, user_id) DO NOTHING", nativeQuery = true)
    int insertForAllMembers(@Param("tripId") UUID tripId);

    /** A participant with the name to show and whether the account is a member of the trip now. */
    interface Person {
        UUID getParticipantId();

        UUID getUserId();

        String getDisplayName();

        boolean getCurrentMember();
    }

    @Query(value = "SELECT p.id AS \"participantId\", p.user_id AS \"userId\", "
            + "coalesce(u.display_name, p.guest_name) AS \"displayName\", "
            + "(m.user_id IS NOT NULL) AS \"currentMember\" "
            + "FROM trip_participants p LEFT JOIN users u ON u.id = p.user_id "
            + "LEFT JOIN trip_members m ON m.trip_id = p.trip_id AND m.user_id = p.user_id "
            + "WHERE p.trip_id = :tripId ORDER BY p.id", nativeQuery = true)
    List<Person> people(@Param("tripId") UUID tripId);

    @Query("select p from TripParticipant p where p.tripId = :tripId and p.userId = :userId")
    Optional<TripParticipant> findByUser(@Param("tripId") UUID tripId, @Param("userId") UUID userId);

    @Query("select p from TripParticipant p where p.tripId = :tripId order by p.id")
    List<TripParticipant> findByTrip(@Param("tripId") UUID tripId);

    @Query("select count(p) from TripParticipant p where p.tripId = :tripId")
    long countByTrip(@Param("tripId") UUID tripId);
}
