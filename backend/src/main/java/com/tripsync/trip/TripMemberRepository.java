package com.tripsync.trip;

import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import org.springframework.data.domain.Limit;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.Repository;
import org.springframework.data.repository.query.Param;
import org.springframework.transaction.annotation.Transactional;

/**
 * Membership reads and the writes the application is allowed to make. Not a JpaRepository: there is no
 * generic save/delete. The only writes are the OWNER row at trip creation, adding and removing a plain MEMBER
 * row, and the role swap of an ownership transfer. An OWNER row is never deleted here (it goes away only with
 * its trip, by cascade); its role changes only together with another member's promotion and
 * {@link TripRepository#changeOwner} in one transaction, or the database refuses the commit (V3).
 */
interface TripMemberRepository extends Repository<TripMember, TripMemberId> {

    /**
     * Maximum number of members {@link #findMembers} returns (no pagination yet). This MUST equal the maximum
     * number of members a trip may have, owner included, so the list can never silently omit a member.
     * Accepting an invitation is the only way to add members ({@link #insertMemberIfRoom}); it enforces this
     * maximum under the trip row lock (count and insert in one statement), so two concurrent accepts cannot
     * exceed it. Raising it needs pagination or a matching change of that enforcement.
     */
    int MEMBER_LIMIT = 50;

    /** The user's role in the trip; empty when the user is not a member (or the trip does not exist). */
    @Query("select m.role from TripMember m where m.tripId = :tripId and m.userId = :userId")
    Optional<TripRole> findRole(@Param("tripId") UUID tripId, @Param("userId") UUID userId);

    /** The accounts that are members of the trip, owner included. */
    @Query("SELECT m.id.userId FROM TripMember m WHERE m.id.tripId = :tripId")
    Set<UUID> findMemberIds(@Param("tripId") UUID tripId);

    /**
     * Members of the trip, but only if {@code callerId} is one of them (same statement, so revocation is
     * immediate and atomic): empty for a non-member and for a missing trip, never empty for a member
     * because the owner is always in the list. OWNER first, then joined_at, then user id (a total order),
     * capped at {@link #MEMBER_LIMIT}. Joins users for the display name only; the email is never selected.
     */
    @Query("""
            select new com.tripsync.trip.MemberView(m.userId, u.displayName, m.role, m.joinedAt)
            from TripMember m join com.tripsync.user.User u on u.id = m.userId
            where m.tripId = :tripId
              and exists (select 1 from TripMember me where me.tripId = :tripId and me.userId = :callerId)
            order by case when m.role = com.tripsync.trip.TripRole.OWNER then 0 else 1 end, m.joinedAt, m.userId
            """)
    List<MemberView> findMembers(@Param("tripId") UUID tripId, @Param("callerId") UUID callerId, Limit limit);

    /** Number of members of the trip, owner included. */
    @Query("select count(m) from TripMember m where m.tripId = :tripId")
    long countMembers(@Param("tripId") UUID tripId);

    /**
     * The raw emails of the trip's members (at most {@link #MEMBER_LIMIT}). Only for in-process comparison
     * by {@link TripOwnership#hasMemberWithEmail}; never put in a response or a log.
     */
    @Query(value = "SELECT u.email FROM trip_members m JOIN users u ON u.id = m.user_id WHERE m.trip_id = :tripId "
            + "LIMIT " + MEMBER_LIMIT, nativeQuery = true)
    List<String> findMemberEmails(@Param("tripId") UUID tripId);

    /**
     * Inserts the OWNER row of a just-inserted trip. Must run in the transaction that inserts the trip
     * (flushes it first); the database refuses to commit a trip without it.
     */
    @Modifying(flushAutomatically = true, clearAutomatically = true)
    @Transactional
    @Query(value = "INSERT INTO trip_members (trip_id, user_id, role, joined_at) "
            + "VALUES (:tripId, :userId, 'OWNER', now())", nativeQuery = true)
    int insertOwner(@Param("tripId") UUID tripId, @Param("userId") UUID userId);

    /**
     * Deletes the user's plain MEMBER row. One atomic statement: of two concurrent removals of the same row
     * exactly one gets 1, the other waits for the row lock and gets 0. The role filter makes it impossible
     * to delete an OWNER row.
     *
     * @return 1 if removed, 0 if the user is not a MEMBER of the trip (not a member at all, or the OWNER)
     */
    @Modifying(flushAutomatically = true, clearAutomatically = true)
    @Transactional
    @Query(value = "DELETE FROM trip_members WHERE trip_id = :tripId AND user_id = :userId AND role = 'MEMBER'",
            nativeQuery = true)
    int deleteMember(@Param("tripId") UUID tripId, @Param("userId") UUID userId);

    /**
     * First half of an ownership transfer: the OWNER becomes a MEMBER. Must run BEFORE {@link #promoteMember}
     * (trip_members_one_owner_idx is checked immediately), under the trip row lock.
     *
     * @return 1, or 0 if the user is not the trip's OWNER
     */
    @Modifying(flushAutomatically = true, clearAutomatically = true)
    @Transactional
    @Query(value = "UPDATE trip_members SET role = 'MEMBER' "
            + "WHERE trip_id = :tripId AND user_id = :userId AND role = 'OWNER'", nativeQuery = true)
    int demoteOwner(@Param("tripId") UUID tripId, @Param("userId") UUID userId);

    /**
     * Second half of an ownership transfer: a MEMBER becomes the OWNER.
     *
     * @return 1, or 0 if the user is not a MEMBER of the trip
     */
    @Modifying(flushAutomatically = true, clearAutomatically = true)
    @Transactional
    @Query(value = "UPDATE trip_members SET role = 'OWNER' "
            + "WHERE trip_id = :tripId AND user_id = :userId AND role = 'MEMBER'", nativeQuery = true)
    int promoteMember(@Param("tripId") UUID tripId, @Param("userId") UUID userId);

    /**
     * Inserts a plain MEMBER row if the trip has fewer than {@code limit} members, counted in the same
     * statement; an existing (trip, user) row is left alone (ON CONFLICT DO NOTHING). Exact only under the
     * trip row lock ({@link TripRepository#lockById}). joined_at is the wall clock.
     *
     * @return 1 if inserted, 0 if the trip is full or the user already is a member
     */
    @Modifying(flushAutomatically = true, clearAutomatically = true)
    @Transactional
    @Query(value = "INSERT INTO trip_members (trip_id, user_id, role, joined_at) "
            + "SELECT CAST(:tripId AS uuid), CAST(:userId AS uuid), 'MEMBER', clock_timestamp() "
            + "WHERE (SELECT count(*) FROM trip_members WHERE trip_id = CAST(:tripId AS uuid)) < :limit "
            + "ON CONFLICT (trip_id, user_id) DO NOTHING", nativeQuery = true)
    int insertMemberIfRoom(@Param("tripId") UUID tripId, @Param("userId") UUID userId, @Param("limit") int limit);
}
