package com.tripsync.routing;

/** Carries a category only: no cause, URL, key, coordinate or provider text can reach a log through it. */
final class RoutingProviderException extends RuntimeException {

    enum Category {
        NOT_CONFIGURED, KEY_REJECTED, REQUEST_REJECTED, RATE_LIMITED, SERVER_ERROR, REDIRECT, OVERSIZED,
        MALFORMED, TIMEOUT, NETWORK, CLIENT_SETUP, INTERRUPTED
    }

    private final transient Category category;

    RoutingProviderException(Category category) {
        super("Routing provider failure: " + category);
        this.category = category;
    }

    Category category() {
        return category;
    }

    /** Whether asking again for another leg could only fail the same way, or make it worse. */
    boolean stopsTheRequest() {
        return switch (category) {
            case NOT_CONFIGURED, KEY_REJECTED, RATE_LIMITED, CLIENT_SETUP, INTERRUPTED -> true;
            default -> false;
        };
    }
}
