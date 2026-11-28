package com.tripsync.cover;

/**
 * Why a provider call gave no usable answer: a bare category. It carries no message, cause or stack trace from the
 * HTTP client, so nothing about the request or the answer can leak through it.
 */
final class CoverProviderException extends RuntimeException {

    enum Category {
        CLIENT_SETUP, TIMEOUT, NETWORK, INTERRUPTED, REDIRECT, KEY_REJECTED, RATE_LIMITED, NOT_FOUND,
        REQUEST_REJECTED, SERVER_ERROR, OVERSIZED, MALFORMED,
        /** The photograph's own data is missing or not acceptable. */
        UNUSABLE_PHOTO
    }

    private final Category category;

    CoverProviderException(Category category) {
        super(category.name(), null, false, false);
        this.category = category;
    }

    Category category() {
        return category;
    }
}
