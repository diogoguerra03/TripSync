package com.tripsync.checklist;

import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.Repository;
import org.springframework.data.repository.query.Param;

/** Checklists, always addressed by trip. Nothing here authorizes; writes happen under the trip lock. */
interface ChecklistRepository extends Repository<Checklist, UUID> {

    Checklist save(Checklist checklist);

    @Query("select c from Checklist c where c.tripId = :tripId order by c.position, c.id")
    List<Checklist> findByTrip(@Param("tripId") UUID tripId);

    @Query("select c from Checklist c where c.tripId = :tripId and c.id = :id")
    Optional<Checklist> find(@Param("tripId") UUID tripId, @Param("id") UUID id);

    @Query("select count(c) from Checklist c where c.tripId = :tripId")
    long countByTrip(@Param("tripId") UUID tripId);

    @Query("select coalesce(max(c.position), -1) + 1 from Checklist c where c.tripId = :tripId")
    int nextPosition(@Param("tripId") UUID tripId);

    @Query("select c.id from Checklist c where c.tripId = :tripId order by c.position, c.id")
    List<UUID> ids(@Param("tripId") UUID tripId);

    /** @return 1, or 0 if there is no such checklist in this trip at that version */
    @Modifying(flushAutomatically = true, clearAutomatically = true)
    @Query(value = "UPDATE checklists SET title = :title, version = version + 1, updated_at = clock_timestamp() "
            + "WHERE id = :id AND trip_id = :tripId AND version = :version", nativeQuery = true)
    int rename(@Param("tripId") UUID tripId, @Param("id") UUID id, @Param("version") int version,
            @Param("title") String title);

    /** The position and nothing else: neither the version nor updated_at moves. */
    @Modifying(flushAutomatically = true, clearAutomatically = true)
    @Query(value = "UPDATE checklists SET position = :position WHERE id = :id AND trip_id = :tripId",
            nativeQuery = true)
    int setPosition(@Param("tripId") UUID tripId, @Param("id") UUID id, @Param("position") int position);

    /** Its items go with it. */
    @Modifying(flushAutomatically = true, clearAutomatically = true)
    @Query(value = "DELETE FROM checklists WHERE id = :id AND trip_id = :tripId", nativeQuery = true)
    int delete(@Param("tripId") UUID tripId, @Param("id") UUID id);
}
