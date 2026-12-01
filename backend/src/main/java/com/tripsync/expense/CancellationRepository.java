package com.tripsync.expense;

import java.util.UUID;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.Repository;
import org.springframework.data.repository.query.Param;

/**
 * Cancellation tombstones (table creation_cancellations, V14). Nothing here authorizes; writes need the trip lock.
 * {@code kind} is a {@link CreationKind} name. The domain type only anchors the repository: every query is native.
 */
interface CancellationRepository extends Repository<Settlement, UUID> {

    @Query(value = "SELECT EXISTS (SELECT 1 FROM creation_cancellations WHERE trip_id = :tripId "
            + "AND created_by = :createdBy AND kind = :kind AND client_key = :clientKey)", nativeQuery = true)
    boolean exists(@Param("tripId") UUID tripId, @Param("createdBy") UUID createdBy, @Param("kind") String kind,
            @Param("clientKey") UUID clientKey);

    @Query(value = "SELECT count(*) FROM creation_cancellations WHERE trip_id = :tripId "
            + "AND created_by = :createdBy AND kind = :kind", nativeQuery = true)
    long count(@Param("tripId") UUID tripId, @Param("createdBy") UUID createdBy, @Param("kind") String kind);

    @Modifying(flushAutomatically = true)
    @Query(value = "INSERT INTO creation_cancellations (trip_id, created_by, kind, client_key) "
            + "VALUES (:tripId, :createdBy, :kind, :clientKey)", nativeQuery = true)
    void insert(@Param("tripId") UUID tripId, @Param("createdBy") UUID createdBy, @Param("kind") String kind,
            @Param("clientKey") UUID clientKey);
}
