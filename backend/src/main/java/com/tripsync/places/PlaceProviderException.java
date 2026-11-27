package com.tripsync.places;

/**
 * The provider gave no usable answer. It carries a category and nothing else: no cause and no message from below,
 * because those can contain the request URL, and with it the API key and what was typed.
 */
final class PlaceProviderException extends RuntimeException {

    enum Category {
        NOT_CONFIGURED, KEY_REJECTED, REQUEST_REJECTED, RATE_LIMITED, SERVER_ERROR, REDIRECT, OVERSIZED,
        MALFORMED, TIMEOUT, NETWORK, CLIENT_SETUP, INTERRUPTED
    }

    private final transient Category category;

    PlaceProviderException(Category category) {
        super("Place provider failure: " + category);
        this.category = category;
    }

    Category category() {
        return category;
    }
}
