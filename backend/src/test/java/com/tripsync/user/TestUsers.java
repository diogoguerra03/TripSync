package com.tripsync.user;

import java.time.Instant;
import java.util.Map;
import java.util.UUID;
import org.springframework.test.util.ReflectionTestUtils;

final class TestUsers {

    private TestUsers() {
    }

    static User user(UUID id, String email, String displayName, Instant createdAt, Instant updatedAt) {
        User user = new User();
        ReflectionTestUtils.setField(user, "id", id);
        ReflectionTestUtils.setField(user, "email", email);
        ReflectionTestUtils.setField(user, "displayName", displayName);
        ReflectionTestUtils.setField(user, "createdAt", createdAt);
        ReflectionTestUtils.setField(user, "updatedAt", updatedAt);
        return user;
    }

    static User withUsername(User user, String username, Instant usernameChangedAt) {
        ReflectionTestUtils.setField(user, "username", username);
        ReflectionTestUtils.setField(user, "usernameChangedAt", usernameChangedAt);
        return user;
    }

    static CurrentIdentity identity(UUID id, String email, Map<String, Object> claims) {
        return new CurrentIdentity(id, email, claims);
    }
}
