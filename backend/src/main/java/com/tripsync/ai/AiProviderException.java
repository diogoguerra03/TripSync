package com.tripsync.ai;

/**
 * A request to the provider that gave nothing usable. It carries a category, the usage when the provider reported it,
 * and the wait the provider asked for: never a cause, a message of the provider, the request or the key.
 */
public final class AiProviderException extends RuntimeException {

    public enum Category {
        /** Switched off, or no key. Nothing was sent. */
        NOT_CONFIGURED,
        /** The request is over the size limit. Nothing was sent. */
        REQUEST_TOO_LARGE,
        /** The request could not be built or handed to the HTTP client. Nothing was sent. */
        CLIENT_SETUP,
        KEY_REJECTED,
        /** The provider wants payment. */
        BILLING,
        MODEL_UNAVAILABLE,
        REQUEST_REJECTED,
        /** A status that says nothing about whether anything was generated. */
        UNEXPECTED_STATUS,
        RATE_LIMITED,
        QUOTA_EXHAUSTED,
        SERVER_ERROR,
        TIMEOUT,
        NETWORK,
        INTERRUPTED,
        REDIRECT,
        OVERSIZED,
        /** The answer is not the documented envelope. */
        MALFORMED,
        /** The provider blocked the request or the answer. */
        REFUSED,
        /** The answer stopped before its end, for instance at the output token limit. */
        TRUNCATED,
        /** Completed without any text. */
        NO_OUTPUT,
        /** The text is not JSON of the requested shape. */
        INVALID_OUTPUT
    }

    private final Category category;
    private final transient AiUsage usage;
    private final Long retryAfterSeconds;

    AiProviderException(Category category) {
        this(category, null, null);
    }

    AiProviderException(Category category, AiUsage usage, Long retryAfterSeconds) {
        super("AI provider failure: " + category, null, false, false);
        this.category = category;
        this.usage = usage;
        this.retryAfterSeconds = retryAfterSeconds;
    }

    public Category category() {
        return category;
    }

    /** Null when the provider did not say. */
    AiUsage usage() {
        return usage;
    }

    /** Null when the provider did not say. */
    public Long retryAfterSeconds() {
        return retryAfterSeconds;
    }
}
