package com.tripsync.checklist;

import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.Repository;
import org.springframework.data.repository.query.Param;

/**
 * Checklist items, always addressed by trip and checklist. Nothing here authorizes; writes happen under the trip
 * lock. Each change writes only its own columns, so that content, completion and position never overwrite each other.
 */
interface ChecklistItemRepository extends Repository<ChecklistItem, UUID> {

    ChecklistItem save(ChecklistItem item);

    @Query("select i from ChecklistItem i where i.tripId = :tripId order by i.position, i.id")
    List<ChecklistItem> findByTrip(@Param("tripId") UUID tripId);

    @Query("select i from ChecklistItem i where i.tripId = :tripId and i.checklistId = :checklistId "
            + "order by i.position, i.id")
    List<ChecklistItem> findByChecklist(@Param("tripId") UUID tripId, @Param("checklistId") UUID checklistId);

    @Query("select i from ChecklistItem i where i.tripId = :tripId and i.checklistId = :checklistId and i.id = :id")
    Optional<ChecklistItem> find(@Param("tripId") UUID tripId, @Param("checklistId") UUID checklistId,
            @Param("id") UUID id);

    @Query("select count(i) from ChecklistItem i where i.tripId = :tripId")
    long countByTrip(@Param("tripId") UUID tripId);

    @Query("select count(i) from ChecklistItem i where i.tripId = :tripId and i.checklistId = :checklistId")
    long countByChecklist(@Param("tripId") UUID tripId, @Param("checklistId") UUID checklistId);

    @Query("select coalesce(max(i.position), -1) + 1 from ChecklistItem i where i.tripId = :tripId "
            + "and i.checklistId = :checklistId")
    int nextPosition(@Param("tripId") UUID tripId, @Param("checklistId") UUID checklistId);

    @Query("select i.id from ChecklistItem i where i.tripId = :tripId and i.checklistId = :checklistId "
            + "order by i.position, i.id")
    List<UUID> ids(@Param("tripId") UUID tripId, @Param("checklistId") UUID checklistId);

    /**
     * Title and assignee, only at that version, which it then increments.
     *
     * @return 1, or 0 if there is no such item at that version
     */
    @Modifying(flushAutomatically = true, clearAutomatically = true)
    @Query(value = "UPDATE checklist_items SET title = :title, assignee_id = CAST(:assignee AS uuid), "
            + "version = version + 1, updated_at = clock_timestamp() WHERE id = :id AND trip_id = :tripId "
            + "AND checklist_id = :checklistId AND version = :version", nativeQuery = true)
    int updateContent(@Param("tripId") UUID tripId, @Param("checklistId") UUID checklistId, @Param("id") UUID id,
            @Param("version") int version, @Param("title") String title, @Param("assignee") UUID assignee);

    /** Completion alone; an item already in that state is not written, so who completed it first stays. */
    @Modifying(flushAutomatically = true, clearAutomatically = true)
    @Query(value = "UPDATE checklist_items SET completed_at = CASE WHEN :completed THEN clock_timestamp() END, "
            + "completed_by = CASE WHEN :completed THEN CAST(:by AS uuid) END WHERE id = :id AND trip_id = :tripId "
            + "AND checklist_id = :checklistId AND (completed_at IS NOT NULL) <> :completed", nativeQuery = true)
    int setCompletion(@Param("tripId") UUID tripId, @Param("checklistId") UUID checklistId, @Param("id") UUID id,
            @Param("completed") boolean completed, @Param("by") UUID by);

    @Modifying(flushAutomatically = true, clearAutomatically = true)
    @Query(value = "UPDATE checklist_items SET position = :position WHERE id = :id AND trip_id = :tripId "
            + "AND checklist_id = :checklistId", nativeQuery = true)
    int setPosition(@Param("tripId") UUID tripId, @Param("checklistId") UUID checklistId, @Param("id") UUID id,
            @Param("position") int position);

    @Modifying(flushAutomatically = true, clearAutomatically = true)
    @Query(value = "DELETE FROM checklist_items WHERE id = :id AND trip_id = :tripId "
            + "AND checklist_id = :checklistId", nativeQuery = true)
    int delete(@Param("tripId") UUID tripId, @Param("checklistId") UUID checklistId, @Param("id") UUID id);
}
