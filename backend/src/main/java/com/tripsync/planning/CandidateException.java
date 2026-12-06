package com.tripsync.planning;

/**
 * Candidates could not be retrieved. It carries a code and a wait, nothing else: no provider message, no place, no
 * name of the trip. Whoever exposes it (no endpoint does yet) gives each code an HTTP answer.
 */
public final class CandidateException extends RuntimeException {

    public enum Code {
        /** The request itself is not allowed: no interest, too many, a number out of range. */
        INVALID_REQUEST,
        /** Switched off or without a key: nothing was sent and no credit was reserved. */
        UNAVAILABLE,
        /** Too many generations at once, or no room at the provider within the deadline: nothing was spent. */
        BUSY,
        /** This user has used their share of the day. */
        USER_LIMIT,
        /** Everyone together has used planning's share of the day. */
        DAILY_LIMIT,
        DESTINATION_NOT_FOUND,
        DESTINATION_AMBIGUOUS,
        NOT_ENOUGH_PLACES,
        /** The provider failed: there is no partial answer. */
        PROVIDER_ERROR,
        /** The generation took longer than its deadline. */
        DEADLINE
    }

    private final Code code;
    private final long retryAfterSeconds;

    CandidateException(Code code) {
        this(code, 0);
    }

    CandidateException(Code code, long retryAfterSeconds) {
        super("Candidates failed: " + code, null, false, false);
        this.code = code;
        this.retryAfterSeconds = retryAfterSeconds;
    }

    public Code code() {
        return code;
    }

    /** Seconds to wait, or 0 when waiting is not what helps. */
    public long retryAfterSeconds() {
        return retryAfterSeconds;
    }
}
