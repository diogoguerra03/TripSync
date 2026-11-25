package com.tripsync.user;

import java.time.Instant;
import java.util.UUID;

/**
 * The current user. username is null until claimed; usernameRequired is derived (username == null), never stored;
 * usernameChangeableAt is null until the first RENAME, then that rename time plus the 30-day cooldown (it may be in
 * the past, meaning "now": it is deliberately not clamped).
 */
public record UserResponse(UUID id, String email, String displayName, Instant createdAt, String username,
        boolean usernameRequired, Instant usernameChangeableAt) {

    static UserResponse from(User user) {
        Instant changedAt = user.getUsernameChangedAt();
        return new UserResponse(user.getId(), user.getEmail(), user.getDisplayName(), user.getCreatedAt(),
                user.getUsername(), user.getUsername() == null,
                changedAt == null ? null : changedAt.plus(UsernameService.COOLDOWN));
    }
}
