package com.tripsync.checklist;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.Instant;
import java.util.UUID;
import org.hibernate.annotations.Generated;
import org.hibernate.generator.EventType;

/**
 * One item of a checklist (table checklist_items, V15), insert and read only as {@link Checklist}. assigneeId is a
 * current member's account or null; completedAt is null while the item is open.
 */
@Entity
@Table(name = "checklist_items")
class ChecklistItem {

    @Id
    @GeneratedValue
    @Column(nullable = false, updatable = false)
    private UUID id;

    @Column(name = "trip_id", nullable = false, updatable = false)
    private UUID tripId;

    @Column(name = "checklist_id", nullable = false, updatable = false)
    private UUID checklistId;

    @Column(nullable = false, length = 200, updatable = false)
    private String title;

    @Column(name = "assignee_id", updatable = false)
    private UUID assigneeId;

    @Column(nullable = false, updatable = false)
    private int position;

    @Column(nullable = false, updatable = false)
    private int version;

    @Column(name = "completed_at", insertable = false, updatable = false)
    private Instant completedAt;

    @Column(name = "completed_by", insertable = false, updatable = false)
    private UUID completedBy;

    @Column(name = "created_by", nullable = false, updatable = false)
    private UUID createdBy;

    @Generated(event = EventType.INSERT)
    @Column(name = "created_at", nullable = false, insertable = false, updatable = false)
    private Instant createdAt;

    @Generated(event = EventType.INSERT)
    @Column(name = "updated_at", nullable = false, insertable = false, updatable = false)
    private Instant updatedAt;

    protected ChecklistItem() {
    }

    ChecklistItem(UUID tripId, UUID checklistId, UUID createdBy, String title, UUID assigneeId, int position) {
        this.tripId = tripId;
        this.checklistId = checklistId;
        this.createdBy = createdBy;
        this.title = title;
        this.assigneeId = assigneeId;
        this.position = position;
    }

    UUID getId() {
        return id;
    }

    UUID getChecklistId() {
        return checklistId;
    }

    String getTitle() {
        return title;
    }

    UUID getAssigneeId() {
        return assigneeId;
    }

    int getVersion() {
        return version;
    }

    Instant getCompletedAt() {
        return completedAt;
    }
}
