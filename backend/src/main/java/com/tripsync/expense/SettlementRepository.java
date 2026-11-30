package com.tripsync.expense;

import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.Repository;
import org.springframework.data.repository.query.Param;

/** Recorded payments, always addressed by trip. Nothing here authorizes; writes go through the store. */
interface SettlementRepository extends Repository<Settlement, UUID> {

    Settlement save(Settlement settlement);

    /** Deleted ones too: the caller decides what a deleted settlement means. */
    @Query("select s from Settlement s where s.tripId = :tripId and s.id = :id")
    Optional<Settlement> find(@Param("tripId") UUID tripId, @Param("id") UUID id);

    /** The record a creation key stands for, deleted or not. */
    @Query("select s from Settlement s where s.tripId = :tripId and s.createdBy = :createdBy "
            + "and s.clientKey = :clientKey")
    Optional<Settlement> findByClientKey(@Param("tripId") UUID tripId, @Param("createdBy") UUID createdBy,
            @Param("clientKey") UUID clientKey);

    @Query("select count(s) from Settlement s where s.tripId = :tripId")
    long countRecords(@Param("tripId") UUID tripId);

    @Query("select count(s) from Settlement s where s.tripId = :tripId and s.deletedAt is null")
    long countLive(@Param("tripId") UUID tripId);

    /** The live settlements in the order they are listed. */
    @Query("select s from Settlement s where s.tripId = :tripId and s.deletedAt is null "
            + "order by s.date desc, s.createdAt desc, s.id")
    List<Settlement> live(@Param("tripId") UUID tripId);

    /** @return 1, or 0 if there is no such live settlement in this trip */
    @Modifying(flushAutomatically = true, clearAutomatically = true)
    @Query(value = "UPDATE settlements SET deleted_at = clock_timestamp(), deleted_by = :deletedBy "
            + "WHERE id = :id AND trip_id = :tripId AND deleted_at IS NULL", nativeQuery = true)
    int softDelete(@Param("tripId") UUID tripId, @Param("id") UUID id, @Param("deletedBy") UUID deletedBy);
}
