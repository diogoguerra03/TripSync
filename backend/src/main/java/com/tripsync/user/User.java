package com.tripsync.user;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.Instant;
import java.util.UUID;

/**
 * Application profile; the id is the identity provider's user id (JWT sub), never generated. Read-only
 * from the application's point of view: all writes are SQL statements in {@link UserRepository} so
 * that created_at and updated_at come from one time source (the database clock).
 */
@Entity
@Table(name = "users")
public class User {

    @Id
    private UUID id;

    @Column(nullable = false, length = 320)
    private String email;

    @Column(name = "display_name", nullable = false, length = 100)
    private String displayName;

    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt;

    @Column(name = "updated_at", nullable = false, updatable = false)
    private Instant updatedAt;

    /** Public handle (canonical form, see {@link Usernames}); null until claimed. Never an identity. */
    @Column(name = "username", length = 30, insertable = false, updatable = false)
    private String username;

    @Column(name = "username_changed_at", insertable = false, updatable = false)
    private Instant usernameChangedAt;

    protected User() {
    }

    public UUID getId() {
        return id;
    }

    public String getEmail() {
        return email;
    }

    public String getDisplayName() {
        return displayName;
    }

    public Instant getCreatedAt() {
        return createdAt;
    }

    public Instant getUpdatedAt() {
        return updatedAt;
    }

    public String getUsername() {
        return username;
    }

    public Instant getUsernameChangedAt() {
        return usernameChangedAt;
    }
}
