package com.tripsync.auth;

import java.util.UUID;

/**
 * Port that asks the identity provider (Supabase Auth) whether the caller has a confirmed email.
 *
 * <p>Contract for callers:
 * <ul>
 *   <li>Call it WITHOUT an open database transaction or lock: it performs a network call of up to the
 *       configured read timeout. Verify first, then open the transaction.</li>
 *   <li>Nothing is cached; every call hits Supabase. Throttling/concurrency limits belong to the caller
 *       (stage 4.3B-2).</li>
 *   <li>Fail closed: anything other than a fully trusted answer is an {@link EmailVerificationException}.</li>
 * </ul>
 */
public interface EmailVerification {

    /**
     * @param accessToken    the caller's raw access token, already validated locally (never logged)
     * @param expectedUserId the {@code sub} of that locally validated JWT; Supabase must answer for the same user
     * @return the confirmed, normalized email as reported by Supabase
     * @throws EmailVerificationException see {@link EmailVerificationException.Reason}
     */
    VerifiedEmail verify(String accessToken, UUID expectedUserId);
}
