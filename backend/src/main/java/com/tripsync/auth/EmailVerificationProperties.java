package com.tripsync.auth;

import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * Settings of the Supabase-backed {@link EmailVerification}. The Supabase base URL is NOT repeated here:
 * it is {@link AuthProperties#supabaseUrl()} (env SUPABASE_URL), so the verifier can only ever talk to
 * the same project whose JWTs we validate.
 *
 * <p>{@code publishableKey} (env SUPABASE_PUBLISHABLE_KEY) must be a {@code sb_publishable_...} key, see
 * {@link PublishableKeyRules}. Messages from {@link #validate(boolean)} never echo it.
 *
 * <p>{@code readTimeout} is the overall deadline for the whole exchange (headers and body); the HTTP
 * client additionally applies {@code connectTimeout} to establishing the connection.
 */
@ConfigurationProperties("tripsync.auth.email-verification")
public record EmailVerificationProperties(
        String publishableKey, Duration connectTimeout, Duration readTimeout, Integer maxResponseBytes) {

    static final Duration MIN_TIMEOUT = Duration.ofMillis(100);
    static final Duration MAX_TIMEOUT = Duration.ofSeconds(10);
    static final int MIN_BYTES = 1024;
    static final int MAX_BYTES = 1024 * 1024;

    public EmailVerificationProperties {
        publishableKey = publishableKey == null ? "" : publishableKey.strip();
        connectTimeout = connectTimeout == null ? Duration.ofSeconds(2) : connectTimeout;
        readTimeout = readTimeout == null ? Duration.ofSeconds(3) : readTimeout;
        maxResponseBytes = maxResponseBytes == null ? 64 * 1024 : maxResponseBytes;
    }

    boolean hasKey() {
        return !publishableKey.isEmpty();
    }

    /**
     * Startup validation. In prod the key is mandatory; in dev/test a blank key is allowed (the verifier
     * then fails closed with UNAVAILABLE). A configured key is always checked, in every profile.
     */
    void validate(boolean prod) {
        checkRange(connectTimeout, "connect-timeout");
        checkRange(readTimeout, "read-timeout");
        if (maxResponseBytes < MIN_BYTES || maxResponseBytes > MAX_BYTES) {
            throw new IllegalStateException("tripsync.auth.email-verification.max-response-bytes is out of range");
        }
        if (!hasKey()) {
            if (prod) {
                throw new IllegalStateException(
                        "SUPABASE_PUBLISHABLE_KEY is not set (tripsync.auth.email-verification.publishable-key)");
            }
            return;
        }
        PublishableKeyRules.validate(publishableKey);
    }

    private static void checkRange(Duration value, String name) {
        if (value.compareTo(MIN_TIMEOUT) < 0 || value.compareTo(MAX_TIMEOUT) > 0) {
            throw new IllegalStateException("tripsync.auth.email-verification." + name + " must be between "
                    + MIN_TIMEOUT.toMillis() + "ms and " + MAX_TIMEOUT.toSeconds() + "s");
        }
    }

    /** Never print the key. */
    @Override
    public String toString() {
        return "EmailVerificationProperties[connectTimeout=" + connectTimeout + ", readTimeout=" + readTimeout
                + ", maxResponseBytes=" + maxResponseBytes + ", publishableKey=" + (hasKey() ? "***" : "<unset>") + "]";
    }
}
