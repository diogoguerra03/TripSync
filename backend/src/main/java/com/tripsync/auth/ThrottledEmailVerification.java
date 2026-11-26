package com.tripsync.auth;

import java.util.UUID;

/**
 * Decorator that puts {@link EmailVerificationThrottle} in front of EVERY {@link EmailVerification} call, i.e. of
 * all four invitee endpoints, of PUT /me/username and of leaving a trip, BEFORE the outbound Supabase request and
 * before any database work (the caller
 * verifies first, see InviteeInvitationService). It is also applied to the dev "not configured" verifier, where
 * it is harmless.
 *
 * <ul>
 *   <li>Keyed by {@code expectedUserId}, the subject of the locally validated JWT, never a client value.</li>
 *   <li>A local refusal is {@link VerificationThrottledException} (429 verification_throttled); the failures of the
 *       delegate (401/403/502/503) pass through unchanged.</li>
 *   <li>Fail closed: if the throttle itself fails unexpectedly, the call is refused with the 503 of
 *       {@link EmailVerificationException.Reason#UNAVAILABLE}; verification is never skipped.</li>
 *   <li>The in-flight permit is released in {@code finally}: after success, any exception and interruption.</li>
 *   <li>Nothing is cached and no database resource is held.</li>
 * </ul>
 * Limits are per instance (see {@link EmailVerificationThrottleProperties}).
 */
final class ThrottledEmailVerification implements EmailVerification {

    private final EmailVerification delegate;
    private final EmailVerificationThrottle throttle;

    ThrottledEmailVerification(EmailVerification delegate, EmailVerificationThrottle throttle) {
        this.delegate = delegate;
        this.throttle = throttle;
    }

    @Override
    public VerifiedEmail verify(String accessToken, UUID expectedUserId) {
        EmailVerificationThrottle.Permit permit = acquire(expectedUserId);
        try {
            return delegate.verify(accessToken, expectedUserId);
        } finally {
            permit.close();
        }
    }

    private EmailVerificationThrottle.Permit acquire(UUID user) {
        try {
            return throttle.acquire(user);
        } catch (VerificationThrottledException e) {
            throw e;
        } catch (RuntimeException e) {
            throw new EmailVerificationException(EmailVerificationException.Reason.UNAVAILABLE);
        }
    }

    /** The wrapped verifier (tests only). */
    EmailVerification delegate() {
        return delegate;
    }
}
