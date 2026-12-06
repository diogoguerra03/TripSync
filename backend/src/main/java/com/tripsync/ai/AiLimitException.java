package com.tripsync.ai;

/** A limit of this application refused the request: nothing was sent and nothing was consumed. */
public final class AiLimitException extends RuntimeException {

    public enum Reason {
        USER_REQUESTS,
        GLOBAL_REQUESTS,
        USER_TOKENS,
        GLOBAL_TOKENS,
        /** The user already has as many requests in flight as allowed. */
        USER_BUSY,
        /** Everyone together already has. */
        BUSY
    }

    private final Reason reason;
    private final long retryAfterSeconds;

    AiLimitException(Reason reason, long retryAfterSeconds) {
        super("AI limit reached: " + reason, null, false, false);
        this.reason = reason;
        this.retryAfterSeconds = retryAfterSeconds;
    }

    public Reason reason() {
        return reason;
    }

    public long retryAfterSeconds() {
        return retryAfterSeconds;
    }
}
