package com.tripsync.user;

/**
 * A value is not a valid username. Carries only the {@link Usernames.Violation}; the message is a fixed text
 * built from the violation code and NEVER contains the rejected input (usernames must not leak into logs).
 */
public final class InvalidUsernameException extends IllegalArgumentException {

    private final transient Usernames.Violation violation;

    public InvalidUsernameException(Usernames.Violation violation) {
        super("Invalid username: " + violation);
        this.violation = violation;
    }

    public Usernames.Violation violation() {
        return violation;
    }
}
