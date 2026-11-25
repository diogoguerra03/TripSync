package com.tripsync.user;

import com.fasterxml.jackson.annotation.JsonAnySetter;
import com.fasterxml.jackson.annotation.JsonCreator;
import com.fasterxml.jackson.annotation.JsonProperty;
import com.tripsync.common.StrictStringDeserializer;
import tools.jackson.databind.annotation.JsonDeserialize;

/**
 * Body of PUT /api/v1/me/username: exactly one property, {@code username}. Unlike the lenient profile PATCH, any
 * other property makes the body malformed (400): the any-setter throws a fixed message that never contains the
 * property name or value. The value is kept raw (null when absent or JSON null; a non-string is rejected as
 * "must be a string"); canonicalisation and validation happen in {@link UsernameService}. {@link #toString()}
 * never reveals the username, so a stray log statement or exception diagnostic cannot leak it.
 */
public final class UsernameRequest {

    private final String username;

    @JsonCreator(mode = JsonCreator.Mode.PROPERTIES)
    UsernameRequest(@JsonProperty("username") @JsonDeserialize(using = StrictStringDeserializer.class) String username) {
        this.username = username;
    }

    String username() {
        return username;
    }

    @JsonAnySetter
    void rejectUnknownProperty(String name, Object value) {
        throw new IllegalArgumentException("Unexpected property");
    }

    @Override
    public String toString() {
        return "UsernameRequest[redacted]";
    }
}
