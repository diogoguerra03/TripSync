package com.tripsync.email;

import java.time.Duration;

/**
 * What a provider call came to. The four kinds are the whole retry policy:
 * <ul>
 *   <li>{@code ACCEPTED}: the provider took the message (it says nothing about delivery).</li>
 *   <li>{@code NOT_SENT_RETRYABLE}: the provider provably did not take it (no connection, or an explicit 429): safe to retry.</li>
 *   <li>{@code NOT_SENT_PERMANENT}: the provider refused it and a retry cannot help.</li>
 *   <li>{@code UNCERTAIN}: the request may or may not have produced an email. Never retried automatically.</li>
 * </ul>
 * {@code code} is a short fixed token (never provider text, an address or a secret).
 */
public record SendResult(Kind kind, String code, String messageId, Duration retryAfter) {

    public enum Kind { ACCEPTED, NOT_SENT_RETRYABLE, NOT_SENT_PERMANENT, UNCERTAIN }

    public static SendResult accepted(String messageId) {
        return new SendResult(Kind.ACCEPTED, "accepted", messageId, null);
    }

    public static SendResult retryable(String code, Duration retryAfter) {
        return new SendResult(Kind.NOT_SENT_RETRYABLE, code, null, retryAfter);
    }

    public static SendResult permanent(String code) {
        return new SendResult(Kind.NOT_SENT_PERMANENT, code, null, null);
    }

    public static SendResult uncertain(String code) {
        return new SendResult(Kind.UNCERTAIN, code, null, null);
    }
}
