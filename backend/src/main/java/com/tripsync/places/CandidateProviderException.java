package com.tripsync.places;

/**
 * The provider gave no usable answer. Like {@link PlaceProviderException} it carries a category and nothing else: no
 * cause and no message from below, which can contain the request URL and so the key.
 */
public final class CandidateProviderException extends RuntimeException {

    public enum Category {
        NOT_CONFIGURED, KEY_REJECTED, REQUEST_REJECTED, RATE_LIMITED, SERVER_ERROR, REDIRECT, OVERSIZED, MALFORMED,
        TIMEOUT, NETWORK, CLIENT_SETUP, INTERRUPTED
    }

    private final transient Category category;

    public CandidateProviderException(Category category) {
        super("Candidate provider failure: " + category, null, false, false);
        this.category = category;
    }

    public Category category() {
        return category;
    }

    /**
     * Whether the provider may have received the request and so charged for it. False only when nothing left this
     * application; every other failure may have been charged, so it stays charged.
     */
    public boolean mayHaveBeenCharged() {
        return category != Category.NOT_CONFIGURED && category != Category.CLIENT_SETUP;
    }
}
