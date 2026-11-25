package com.tripsync.user;

/**
 * A username in canonical form; it can only be built through validation ({@link Usernames#parseCanonical},
 * {@link Usernames#parseLenient} or the constructor, which validates). A username is a public handle, never an
 * identity: it deliberately implements no identity/security interface and must not be used for authorization.
 *
 * <p>{@link #toString()} never reveals the value, so an accidental log statement cannot leak it; use
 * {@link #value()} explicitly where the text is needed.
 */
public record Username(String value) {

    public Username {
        Usernames.check(value).ifPresent(v -> {
            throw new InvalidUsernameException(v);
        });
    }

    @Override
    public String toString() {
        return "Username[redacted]";
    }
}
