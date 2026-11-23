package com.tripsync.auth;

import java.util.UUID;

/**
 * An email that Supabase Auth itself reported as confirmed for {@code userId}. {@code email} is already
 * normalized (stripped, NFC, lower-case) and comes from Supabase, never from the JWT or the client.
 */
public record VerifiedEmail(UUID userId, String email) {

    /** Never print the email or user id (they would end up in logs). */
    @Override
    public String toString() {
        return "VerifiedEmail[REDACTED]";
    }
}
