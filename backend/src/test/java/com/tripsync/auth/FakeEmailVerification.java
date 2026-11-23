package com.tripsync.auth;

import java.util.UUID;

/** Test double for later stages: returns a fixed email or throws a fixed reason. Test-only. */
final class FakeEmailVerification implements EmailVerification {

    private final String email;
    private final EmailVerificationException.Reason failure;

    private FakeEmailVerification(String email, EmailVerificationException.Reason failure) {
        this.email = email;
        this.failure = failure;
    }

    static FakeEmailVerification verified(String normalizedEmail) {
        return new FakeEmailVerification(normalizedEmail, null);
    }

    static FakeEmailVerification failing(EmailVerificationException.Reason reason) {
        return new FakeEmailVerification(null, reason);
    }

    @Override
    public VerifiedEmail verify(String accessToken, UUID expectedUserId) {
        if (failure != null) {
            throw new EmailVerificationException(failure);
        }
        return new VerifiedEmail(expectedUserId, email);
    }
}
