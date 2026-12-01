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
 * One checklist (table checklists, V15). As the activity entity: no setters and every column
 * {@code updatable = false}, so JPA inserts and reads; changes are the targeted statements of the repository.
 * {@code version} is managed there, not with {@code @Version}.
 */
@Entity
@Table(name = "checklists")
class Checklist {

    @Id
    @GeneratedValue
    @Column(nullable = false, updatable = false)
    private UUID id;

    @Column(name = "trip_id", nullable = false, updatable = false)
    private UUID tripId;

    @Column(nullable = false, length = 100, updatable = false)
    private String title;

    @Column(nullable = false, updatable = false)
    private int position;

    @Column(nullable = false, updatable = false)
    private int version;

    @Column(name = "created_by", nullable = false, updatable = false)
    private UUID createdBy;

    @Generated(event = EventType.INSERT)
    @Column(name = "created_at", nullable = false, insertable = false, updatable = false)
    private Instant createdAt;

    @Generated(event = EventType.INSERT)
    @Column(name = "updated_at", nullable = false, insertable = false, updatable = false)
    private Instant updatedAt;

    protected Checklist() {
    }

    Checklist(UUID tripId, UUID createdBy, String title, int position) {
        this.tripId = tripId;
        this.createdBy = createdBy;
        this.title = title;
        this.position = position;
    }

    UUID getId() {
        return id;
    }

    String getTitle() {
        return title;
    }

    int getVersion() {
        return version;
    }

    UUID getCreatedBy() {
        return createdBy;
    }
}
